/**
 * Course search shared by GET /api/courses and GET /api/courses/stream.
 *
 * Yonsei caps the main form (searchGbn 1) at 200 rows. When a query comes back
 * capped it is split into narrower queries: per college → per department →
 * per credits code → per grade code. Whatever is still capped after the last
 * possible split is reported as `truncated`.
 *
 * A keyword search (searchGbn 2) is capped too and cannot be split; Yonsei runs
 * it over every term, so only the rows of the requested term are kept.
 */
import type { CodeItem, Course, CourseStreamProgress } from '../../shared/types.ts';
import { CourseCollector, str } from './normalize.ts';
import type { NormalizedCourseQuery } from './validate.ts';
import { ROW_CAP } from './yonsei/api.ts';
import type { RawRow, SearchCond } from './yonsei/api.ts';

export interface SearchDeps {
  search(cond: SearchCond): Promise<RawRow[]>;
  colleges(year: string, semester: string, category: string): Promise<CodeItem[]>;
  departments(year: string, semester: string, category: string, college: string): Promise<CodeItem[]>;
  /** Credit filter options without the "all" entry, e.g. 1, 2, 3, * (other). */
  creditOptions(): Promise<CodeItem[]>;
  /** Grade filter options without the "all" entry. */
  gradeOptions(): Promise<CodeItem[]>;
  /** How many sub-queries run at once (default 4). */
  concurrency?: number;
}

export interface SearchEvents {
  onProgress?(progress: CourseStreamProgress): void;
  /** Courses seen for the first time, already de-duplicated. */
  onBatch?(courses: Course[]): void;
  /** A query that hit the row cap and could not be narrowed any further. */
  onCapped?(label: string): void;
}

export interface SearchResult {
  courses: Course[];
  truncated: boolean;
  /** Departments/colleges whose sub-queries stayed capped (see CoursesResponse.truncatedIn). */
  truncatedIn: string[];
  upstreamRequests: number;
}

interface Task {
  cond: SearchCond;
  /** Progress label, e.g. "Graduate School › Physics › 3 credit". */
  label: string;
  /** The college or department a fan-out put this task in; undefined for the query as the user sent it. */
  scope?: string;
  /** The query this one was split from. */
  parent?: Task;
  /** A query below this one stayed capped and cannot be told apart by department (see the safety net). */
  cappedBelow?: boolean;
}

/** Yonsei's "all" value for the grade and credits filters. */
const ALL = '%';
const isAll = (value: string | undefined) => value === undefined || value === '' || value === ALL;

/**
 * Grade "0" (any grade) is not in Yonsei's grade list but is accepted by the
 * filter, and such courses match none of the grades 1–6 — so it has to be part
 * of a grade split for the split to be exhaustive (verified 2026-12-01).
 */
export const ANY_GRADE: CodeItem = { code: '0', name: 'any grade' };

export function baseCond(query: NormalizedCourseQuery): SearchCond {
  const term = { syy: query.year, smtDivCd: query.semester };
  switch (query.mode) {
    case 'english':
      return { ...term, searchGbn: '3' };
    case 'online':
      return { ...term, searchGbn: '4' };
    case 'keyword':
      return { ...term, searchGbn: '2', kwdDivCd: query.keywordType, kwd: query.keyword };
    case 'browse':
      return {
        ...term,
        searchGbn: '1',
        campsBusnsCd: query.category,
        univCd: query.college,
        faclyCd: query.department,
        // "%" is required: with empty grade/credits Yonsei ignores the category.
        hy: query.grade || ALL,
        cdt: query.credits || ALL,
        campsDivCd: query.campus,
        allKwd: query.totalSearch,
      };
  }
}

function rootLabel(query: NormalizedCourseQuery): string {
  switch (query.mode) {
    case 'english':
      return 'All English-taught courses';
    case 'online':
      return 'All online courses';
    case 'keyword':
      return `Keyword "${query.keyword}"`;
    case 'browse':
      return 'Course list';
  }
}

/** Section + department: enough to tell whether a row was found again by a narrower query. */
const coverageKey = (row: RawRow) =>
  [row.syy, row.smtDivCd, row.subjtnb, row.corseDvclsNo, row.prctsCorseDvclsNo, row.estblDeprtCd].map((v) => str(v) ?? '').join('|');

export async function runSearch(query: NormalizedCourseQuery, deps: SearchDeps, events: SearchEvents = {}): Promise<SearchResult> {
  const collector = new CourseCollector();
  const concurrency = Math.max(1, deps.concurrency ?? 4);
  const queue: Task[] = [{ cond: baseCond(query), label: rootLabel(query) }];
  let total = 1;
  let completed = 0;
  let upstreamRequests = 0;
  let truncated = false;
  const truncatedIn = new Set<string>();

  /** Rows of capped queries that were split, and rows of the queries that were not. */
  const splitRows: { row: RawRow; task: Task }[] = [];
  const leafKeys = new Set<string>();
  /** Department codes (faclyCd = a row's estblDeprtCd) whose queries stayed capped. */
  const cappedDepartments = new Set<string>();

  const progress = (label: string) => events.onProgress?.({ completed, total, label });

  // Yonsei ignores two things it is sent (verified 2026-12-01): the term of a
  // keyword search — rows of every term come back — and the college and
  // department of a "total search", which looks through the whole category.
  // Rows the query did not ask for are dropped here.
  let wanted: (row: RawRow) => boolean = () => true;
  if (query.mode === 'keyword') {
    wanted = (row) => str(row.syy) === query.year && str(row.smtDivCd) === query.semester;
  } else if (query.mode === 'browse' && query.totalSearch && (query.department || query.college)) {
    const departments = query.department
      ? [query.department]
      : (await deps.departments(query.year, query.semester, query.category, query.college)).map((department) => department.code);
    const codes = new Set(departments);
    if (codes.size > 0) wanted = (row) => codes.has(str(row.estblDeprtCd) ?? '');
  }

  /** Narrower queries covering `task`, or null when it cannot be split any further. */
  async function split(task: Task): Promise<Task[] | null> {
    const cond = task.cond;
    if (cond.searchGbn !== '1') return null; // only the main form has filters to split on
    const prefix = task.label === rootLabel(query) ? '' : `${task.label} › `;
    const category = cond.campsBusnsCd ?? '';

    if (cond.allKwd) {
      // A total search ignores college and department: splitting by them would repeat the same query.
    } else if (!cond.univCd) {
      const colleges = await deps.colleges(cond.syy, cond.smtDivCd, category);
      if (colleges.length > 0) {
        return colleges.map((college) => ({ cond: { ...cond, univCd: college.code }, label: college.name, scope: college.name, parent: task }));
      }
    } else if (!cond.faclyCd) {
      const departments = await deps.departments(cond.syy, cond.smtDivCd, category, cond.univCd);
      if (departments.length > 0) {
        return departments.map((department) => ({
          cond: { ...cond, faclyCd: department.code },
          label: `${prefix}${department.name}`,
          scope: department.name,
          parent: task,
        }));
      }
    }
    if (isAll(cond.cdt)) {
      const credits = await deps.creditOptions();
      if (credits.length > 0) {
        return credits.map((option) => ({ cond: { ...cond, cdt: option.code }, label: `${prefix}${option.name}`, scope: task.scope, parent: task }));
      }
    }
    if (isAll(cond.hy)) {
      const grades = await deps.gradeOptions();
      if (grades.length > 0) {
        return grades.map((option) => ({ cond: { ...cond, hy: option.code }, label: `${prefix}${option.name}`, scope: task.scope, parent: task }));
      }
    }
    return null;
  }

  async function run(task: Task): Promise<void> {
    progress(task.label);
    const rows = await deps.search(task.cond);
    upstreamRequests++;

    const added = collector.add(rows.filter(wanted));
    if (added.length > 0) events.onBatch?.(added);

    const capped = rows.length >= ROW_CAP && (task.cond.searchGbn === '1' || task.cond.searchGbn === '2');
    const children = capped ? await split(task) : null;
    if (children) {
      for (const row of rows) splitRows.push({ row, task });
      queue.push(...children);
      total += children.length;
    } else {
      if (capped) {
        truncated = true;
        if (task.scope) {
          truncatedIn.add(task.scope);
          if (task.cond.faclyCd) cappedDepartments.add(task.cond.faclyCd);
          else for (let up = task.parent; up; up = up.parent) up.cappedBelow = true;
        }
        events.onCapped?.(task.label);
      }
      for (const row of rows) leafKeys.add(coverageKey(row));
    }
    completed++;
    progress(task.label);
  }

  await new Promise<void>((resolve, reject) => {
    let active = 0;
    let failed = false;
    const pump = () => {
      if (failed) return;
      if (queue.length === 0 && active === 0) {
        resolve();
        return;
      }
      while (active < concurrency && queue.length > 0) {
        const task = queue.shift() as Task;
        active++;
        run(task).then(
          () => {
            active--;
            pump();
          },
          (error) => {
            // One failed sub-query fails the search: a silently incomplete
            // list would be worse than an error (and nothing more is sent).
            failed = true;
            reject(error);
          },
        );
      }
    };
    pump();
  });

  // Safety net: every row of a split query must show up again in a narrower
  // one. If not, the split was not exhaustive and rows may be missing — nobody
  // knows where, so `truncatedIn` cannot be trusted either. Rows of a part that
  // stayed capped are expected to go missing (Yonsei answers each query with
  // another 200 of them) and do not count.
  const expected = ({ row, task }: { row: RawRow; task: Task }) => cappedDepartments.has(str(row.estblDeprtCd) ?? '') || task.cappedBelow === true;
  if (splitRows.some((entry) => !leafKeys.has(coverageKey(entry.row)) && !expected(entry))) {
    truncated = true;
    truncatedIn.clear();
  }

  const courses = collector.courses().sort((a, b) => (a.fullCode < b.fullCode ? -1 : a.fullCode > b.fullCode ? 1 : 0));
  return { courses, truncated, truncatedIn: [...truncatedIn], upstreamRequests };
}
