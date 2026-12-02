import { describe, expect, it } from 'vitest';
import type { CodeItem, Course, CourseStreamProgress } from '../../shared/types.ts';
import { ANY_GRADE, baseCond, runSearch } from '../src/search.ts';
import type { SearchDeps } from '../src/search.ts';
import type { NormalizedCourseQuery } from '../src/validate.ts';
import { ROW_CAP } from '../src/yonsei/api.ts';
import type { RawRow, SearchCond } from '../src/yonsei/api.ts';

const query = (overrides: Partial<NormalizedCourseQuery> = {}): NormalizedCourseQuery => ({
  mode: 'browse',
  year: '2026',
  semester: '20',
  category: 's1',
  college: '',
  department: '',
  grade: '',
  credits: '',
  campus: '',
  totalSearch: '',
  keywordType: '',
  keyword: '',
  ...overrides,
});

interface FakeSection {
  code: string;
  college: string;
  department: string;
  credits: number;
  /** "0" = any grade, otherwise e.g. "3" or "3,4" */
  grade: string;
  campus?: string;
}

/** An in-memory Yonsei: applies the same filters and the 200-row cap. */
function fakeYonsei(sections: FakeSection[], cap = ROW_CAP) {
  const calls: SearchCond[] = [];
  let running = 0;
  let maxRunning = 0;
  const toRow = (s: FakeSection): RawRow => ({
    syy: '2026',
    smtDivCd: '20',
    subjtnb: s.code,
    corseDvclsNo: '01',
    prctsCorseDvclsNo: '00',
    subjtnbCorsePrcts: `${s.code}-01-00`,
    subjtNm: `Course ${s.code}`,
    estblDeprtCd: s.department,
    estblDeprtNm: `Dept ${s.department}`,
    subsrtDivNm: 'ME',
    hy: s.grade,
    cdt: s.credits,
    campsBusnsCd: 's1',
    sysinstDivCd: 'H1',
  });
  const creditMatches = (credits: number, filter: string | undefined) => {
    if (!filter || filter === '%') return true;
    if (filter === '*') return ![1, 2, 3].includes(credits);
    return String(credits) === filter;
  };
  const gradeMatches = (grade: string, filter: string | undefined) => {
    if (!filter || filter === '%') return true;
    return grade.split(',').includes(filter);
  };
  const colleges = [...new Set(sections.map((s) => s.college))];
  const deps: SearchDeps = {
    async search(cond) {
      calls.push(cond);
      running++;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running--;
      if (cond.searchGbn !== '1') return sections.slice(0, cap).map(toRow);
      return sections
        .filter(
          (s) =>
            (!cond.univCd || s.college === cond.univCd) &&
            (!cond.faclyCd || s.department === cond.faclyCd) &&
            creditMatches(s.credits, cond.cdt) &&
            gradeMatches(s.grade, cond.hy) &&
            (!cond.campsDivCd || s.campus === cond.campsDivCd),
        )
        .slice(0, cap)
        .map(toRow);
    },
    async colleges() {
      return colleges.map((code) => ({ code, name: `College ${code}` }));
    },
    async departments(_year, _semester, _category, college) {
      return [...new Set(sections.filter((s) => s.college === college).map((s) => s.department))].map((code) => ({
        code,
        name: `Dept ${code}`,
      }));
    },
    async creditOptions() {
      return [
        { code: '1', name: '1 credit' },
        { code: '2', name: '2 credit' },
        { code: '3', name: '3 credit' },
        { code: '*', name: 'other credits' },
      ];
    },
    async gradeOptions() {
      const grades: CodeItem[] = ['1', '2', '3', '4', '5', '6'].map((code) => ({ code, name: `grade ${code}` }));
      return [ANY_GRADE, ...grades];
    },
  };
  return { deps, calls, maxRunning: () => maxRunning };
}

const make = (count: number, template: (i: number) => Omit<FakeSection, 'code'>, prefix = 'C'): FakeSection[] =>
  Array.from({ length: count }, (_, i) => ({ code: `${prefix}${String(i).padStart(5, '0')}`, ...template(i) }));

describe('baseCond', () => {
  it('maps modes to searchGbn', () => {
    expect(baseCond(query({ mode: 'browse' })).searchGbn).toBe('1');
    expect(baseCond(query({ mode: 'keyword', keywordType: '2', keyword: 'music' }))).toMatchObject({ searchGbn: '2', kwdDivCd: '2', kwd: 'music' });
    expect(baseCond(query({ mode: 'english' }))).toEqual({ syy: '2026', smtDivCd: '20', searchGbn: '3' });
    expect(baseCond(query({ mode: 'online' }))).toEqual({ syy: '2026', smtDivCd: '20', searchGbn: '4' });
  });

  it('sends "%" for unset grade/credits in browse mode', () => {
    expect(baseCond(query({ college: 's1125', campus: 'S', totalSearch: 'x' }))).toEqual({
      syy: '2026',
      smtDivCd: '20',
      searchGbn: '1',
      campsBusnsCd: 's1',
      univCd: 's1125',
      faclyCd: '',
      hy: '%',
      cdt: '%',
      campsDivCd: 'S',
      allKwd: 'x',
    });
    expect(baseCond(query({ grade: '3', credits: '*' }))).toMatchObject({ hy: '3', cdt: '*' });
  });
});

describe('runSearch fan-out', () => {
  it('uses a single request when the result is not capped', async () => {
    const yonsei = fakeYonsei(make(150, () => ({ college: 'A', department: 'A1', credits: 3, grade: '1' })));
    const result = await runSearch(query(), yonsei.deps);
    expect(result).toMatchObject({ truncated: false, upstreamRequests: 1 });
    expect(result.courses).toHaveLength(150);
    expect(yonsei.calls).toHaveLength(1);
  });

  it('handles an empty term', async () => {
    const yonsei = fakeYonsei([]);
    const result = await runSearch(query(), yonsei.deps);
    expect(result).toEqual({ courses: [], truncated: false, truncatedIn: [], upstreamRequests: 1 });
  });

  it('splits a capped category query by college', async () => {
    const sections = [
      ...make(150, () => ({ college: 'A', department: 'A1', credits: 3, grade: '1' }), 'A'),
      ...make(120, () => ({ college: 'B', department: 'B1', credits: 3, grade: '1' }), 'B'),
    ];
    const yonsei = fakeYonsei(sections);
    const result = await runSearch(query(), yonsei.deps);
    expect(result.courses).toHaveLength(270);
    expect(result.truncated).toBe(false);
    expect(result.upstreamRequests).toBe(3);
    expect(yonsei.calls.map((c) => c.univCd)).toEqual(['', 'A', 'B']);
  });

  it('splits by department, then credits, then grade — only where needed', async () => {
    const sections = [
      // college A: 450 rows → departments; A1 small, A2 capped → credits; credits 3 capped → grades
      ...make(50, () => ({ college: 'A', department: 'A1', credits: 3, grade: '1' }), 'A1'),
      ...make(30, () => ({ college: 'A', department: 'A2', credits: 1, grade: '1' }), 'A2x'),
      ...make(20, () => ({ college: 'A', department: 'A2', credits: 6, grade: '0' }), 'A2y'),
      ...make(350, (i) => ({ college: 'A', department: 'A2', credits: 3, grade: ['0', '1', '2', '3', '4', '3,4', '5'][i % 7]! }), 'A2z'),
      // college B: small
      ...make(40, () => ({ college: 'B', department: 'B1', credits: 2, grade: '2' }), 'B'),
    ];
    const yonsei = fakeYonsei(sections);
    const result = await runSearch(query(), yonsei.deps);

    expect(result.courses).toHaveLength(sections.length);
    expect(new Set(result.courses.map((c) => c.code)).size).toBe(sections.length);
    expect(result.truncated).toBe(false);
    // 1 category + 2 colleges + 2 departments (A) + 4 credits (A2) + 7 grades (A2, 3 credits)
    expect(result.upstreamRequests).toBe(1 + 2 + 2 + 4 + 7);
    expect(yonsei.calls).toHaveLength(result.upstreamRequests);

    const describe = (c: SearchCond) => `${c.univCd}/${c.faclyCd}/${c.cdt}/${c.hy}`;
    const seen = yonsei.calls.map(describe);
    expect(seen).toContain('/' + '/%/%');
    expect(seen).toContain('A//%/%');
    expect(seen).toContain('A/A2/%/%');
    expect(seen).toContain('A/A2/*/%');
    expect(seen).toContain('A/A2/3/0'); // "any grade" is part of the grade split
    expect(seen).toContain('A/A2/3/6');
    // nothing below college B or department A1 was split
    expect(seen.filter((s) => s.startsWith('B/'))).toEqual(['B//%/%']);
    expect(seen.filter((s) => s.startsWith('A/A1/'))).toEqual(['A/A1/%/%']);
  });

  it('starts at the department level when a college is given, and at credits when a department is given', async () => {
    const sections = make(260, (i) => ({ college: 'A', department: i % 2 ? 'A1' : 'A2', credits: 3, grade: '1' }));
    const byCollege = fakeYonsei(sections);
    const collegeResult = await runSearch(query({ college: 'A' }), byCollege.deps);
    expect(collegeResult.courses).toHaveLength(260);
    expect(byCollege.calls.map((c) => c.faclyCd)).toEqual(['', 'A2', 'A1']);

    const big = make(260, (i) => ({ college: 'A', department: 'A1', credits: (i % 3) + 1, grade: '1' }));
    const byDepartment = fakeYonsei(big);
    const departmentResult = await runSearch(query({ college: 'A', department: 'A1' }), byDepartment.deps);
    expect(departmentResult.courses).toHaveLength(260);
    expect(departmentResult.truncated).toBe(false);
    expect(byDepartment.calls.map((c) => c.cdt)).toEqual(['%', '1', '2', '3', '*']);
  });

  it('keeps user filters in every sub-query', async () => {
    const sections = make(300, (i) => ({ college: i % 2 ? 'A' : 'B', department: i % 2 ? 'A1' : 'B1', credits: 3, grade: '2', campus: 'S' }));
    const yonsei = fakeYonsei(sections);
    await runSearch(query({ campus: 'S', totalSearch: 'art', grade: '2' }), yonsei.deps);
    expect(yonsei.calls.length).toBeGreaterThan(1);
    for (const call of yonsei.calls) expect(call).toMatchObject({ campsDivCd: 'S', allKwd: 'art', hy: '2', campsBusnsCd: 's1' });
  });

  it('reports truncated when a query is still capped after every split', async () => {
    // 260 sections that are identical for every filter → no split can separate them
    const sections = make(260, () => ({ college: 'A', department: 'A1', credits: 3, grade: '4' }));
    const yonsei = fakeYonsei(sections);
    const capped: string[] = [];
    const result = await runSearch(query(), yonsei.deps, { onCapped: (label) => capped.push(label) });
    expect(result.truncated).toBe(true);
    // the part that stayed capped is named by its department, not by the last split
    expect(result.truncatedIn).toEqual(['Dept A1']);
    expect(capped).toHaveLength(1);
    expect(capped[0]).toContain(' › ');
    expect(result.courses).toHaveLength(ROW_CAP);
    // category → college → department → credits → grades, then it gives up
    expect(yonsei.calls.at(-1)).toMatchObject({ univCd: 'A', faclyCd: 'A1', cdt: '3' });
    expect(yonsei.calls.some((c) => c.hy === '4' && c.cdt === '3')).toBe(true);
  });

  it('reports truncated when the user already fixed grade and credits', async () => {
    const sections = make(230, () => ({ college: 'A', department: 'A1', credits: 3, grade: '4' }));
    const yonsei = fakeYonsei(sections);
    const result = await runSearch(query({ college: 'A', department: 'A1', credits: '3', grade: '4' }), yonsei.deps);
    // the whole query is capped: there is no "everything else" to call complete
    expect(result).toMatchObject({ truncated: true, truncatedIn: [], upstreamRequests: 1 });
    expect(result.courses).toHaveLength(ROW_CAP);
  });

  it('reports truncated when a split turns out not to be exhaustive', async () => {
    // Department "ghost" is missing from the department list, so its rows cannot be re-found.
    const sections = [
      ...make(150, () => ({ college: 'A', department: 'A1', credits: 3, grade: '1' }), 'X'),
      ...make(100, () => ({ college: 'A', department: 'ghost', credits: 3, grade: '1' }), 'Y'),
    ];
    const yonsei = fakeYonsei(sections);
    const deps: SearchDeps = { ...yonsei.deps, departments: async () => [{ code: 'A1', name: 'Dept A1' }] };
    const result = await runSearch(query({ college: 'A' }), deps);
    expect(result.truncated).toBe(true);
    expect(result.truncatedIn).toEqual([]); // unknown where
    expect(result.courses.length).toBeGreaterThanOrEqual(ROW_CAP);
  });

  it('still names the capped department when Yonsei answers each of its queries with other rows', async () => {
    // Like "Ewha Womans University" in the Graduate School: more than 200 sections no filter can separate,
    // and every query returns a different 200 of them — rows of the wider queries are not found again.
    const sections = [
      ...make(260, () => ({ college: 'A', department: 'A1', credits: 3, grade: '0' }), 'A'),
      ...make(50, () => ({ college: 'A', department: 'A2', credits: 3, grade: '1' }), 'B'),
    ];
    const yonsei = fakeYonsei(sections, Infinity);
    const deps: SearchDeps = {
      ...yonsei.deps,
      search: async (cond) => {
        const rows = await yonsei.deps.search(cond);
        return cond.hy && cond.hy !== '%' ? rows.slice(-ROW_CAP) : rows.slice(0, ROW_CAP);
      },
    };
    const result = await runSearch(query({ college: 'A' }), deps);
    expect(result.truncated).toBe(true);
    expect(result.truncatedIn).toEqual(['Dept A1']);
    expect(result.courses).toHaveLength(260 + 50); // the two windows together happen to cover everything
  });

  it('does not name a department when rows are also missing somewhere else', async () => {
    const sections = [
      ...make(260, () => ({ college: 'A', department: 'A1', credits: 3, grade: '0' }), 'A'),
      ...make(30, () => ({ college: 'A', department: 'ghost', credits: 3, grade: '1' }), 'G'),
    ];
    const yonsei = fakeYonsei(sections, Infinity);
    const deps: SearchDeps = {
      ...yonsei.deps,
      // The college query returns the ghost department's rows first; the department list does not know it.
      search: async (cond) => {
        const rows = await yonsei.deps.search(cond);
        return cond.faclyCd ? rows.slice(0, ROW_CAP) : rows.slice(-ROW_CAP);
      },
      departments: async () => [{ code: 'A1', name: 'Dept A1' }],
    };
    const result = await runSearch(query({ college: 'A' }), deps);
    expect(result.truncated).toBe(true);
    expect(result.truncatedIn).toEqual([]);
  });

  it('names a college in truncatedIn when it has no departments to split by', async () => {
    const sections = [
      ...make(260, () => ({ college: 'A', department: 'A1', credits: 3, grade: '4' }), 'A'),
      ...make(50, () => ({ college: 'B', department: 'B1', credits: 3, grade: '1' }), 'B'),
    ];
    const deps: SearchDeps = { ...fakeYonsei(sections).deps, departments: async () => [] };
    const result = await runSearch(query(), deps);
    expect(result.truncated).toBe(true);
    expect(result.truncatedIn).toEqual(['College A']);
    expect(result.courses).toHaveLength(ROW_CAP + 50);
  });

  it('keeps only the rows of the requested term in a keyword search', async () => {
    // Yonsei answers a keyword search with the matching sections of every term.
    const yonsei = fakeYonsei(make(6, () => ({ college: 'A', department: 'A1', credits: 3, grade: '1' })));
    const terms = [
      { syy: '2026', smtDivCd: '20' },
      { syy: '2025', smtDivCd: '20' },
      { syy: '2026', smtDivCd: '10' },
    ];
    const deps: SearchDeps = {
      ...yonsei.deps,
      search: async (cond) => (await yonsei.deps.search(cond)).map((row, i) => ({ ...row, ...terms[i % 3] })),
    };
    const result = await runSearch(query({ mode: 'keyword', keywordType: '2', keyword: 'course' }), deps);
    expect(result.courses.map((c) => c.id)).toEqual(['2026-20-C00000-01-00', '2026-20-C00003-01-00']);
    expect(result.truncated).toBe(false);
  });

  it('reports a capped keyword search as truncated even when few rows are from the requested term', async () => {
    const yonsei = fakeYonsei(make(ROW_CAP + 10, () => ({ college: 'A', department: 'A1', credits: 3, grade: '1' })));
    const deps: SearchDeps = {
      ...yonsei.deps,
      search: async (cond) => (await yonsei.deps.search(cond)).map((row, i) => (i < 3 ? row : { ...row, syy: '2019' })),
    };
    const result = await runSearch(query({ mode: 'keyword', keywordType: '3', keyword: 'kim' }), deps);
    expect(result.courses).toHaveLength(3);
    expect(result.truncated).toBe(true);
  });

  describe('total search (Yonsei ignores college and department)', () => {
    const sections = [
      ...make(120, () => ({ college: 'A', department: 'A1', credits: 3, grade: '1' }), 'A'),
      ...make(60, () => ({ college: 'A', department: 'A2', credits: 2, grade: '1' }), 'B'),
      ...make(90, () => ({ college: 'B', department: 'B1', credits: 3, grade: '2' }), 'C'),
    ];
    const totalSearchYonsei = () => {
      const yonsei = fakeYonsei(sections);
      const calls: SearchCond[] = [];
      const deps: SearchDeps = {
        ...yonsei.deps,
        search: (cond) => {
          calls.push(cond);
          return yonsei.deps.search(cond.allKwd ? { ...cond, univCd: undefined, faclyCd: undefined } : cond);
        },
      };
      return { deps, calls };
    };

    it('keeps only the chosen department', async () => {
      const yonsei = totalSearchYonsei();
      const result = await runSearch(query({ college: 'A', department: 'A2', totalSearch: 'course', credits: '2' }), yonsei.deps);
      expect(result.courses).toHaveLength(60);
      expect(result.courses.every((c) => c.departmentCode === 'A2')).toBe(true);
      expect(result).toMatchObject({ truncated: false, upstreamRequests: 1 });
    });

    it('keeps only the departments of the chosen college, and splits by credits and grade only', async () => {
      const yonsei = totalSearchYonsei();
      const result = await runSearch(query({ college: 'A', totalSearch: 'course' }), yonsei.deps);
      expect(result.courses).toHaveLength(180);
      expect(new Set(result.courses.map((c) => c.departmentCode))).toEqual(new Set(['A1', 'A2']));
      expect(result.truncated).toBe(false);
      // 1 capped query + 4 credit values + 7 grades for the capped "3 credit" one; never one query per college or department
      expect(result.upstreamRequests).toBe(1 + 4 + 7);
      expect(yonsei.calls.every((c) => c.univCd === 'A' && !c.faclyCd)).toBe(true);
    });

    it('does not fan out over colleges for a whole category either', async () => {
      const yonsei = totalSearchYonsei();
      const result = await runSearch(query({ totalSearch: 'course' }), yonsei.deps);
      expect(result.courses).toHaveLength(270);
      expect(result.upstreamRequests).toBe(1 + 4 + 7);
      expect(yonsei.calls.every((c) => !c.univCd && !c.faclyCd)).toBe(true);
    });
  });

  it('cannot split keyword searches: capped → truncated', async () => {
    const capped = fakeYonsei(make(300, () => ({ college: 'A', department: 'A1', credits: 3, grade: '1' })));
    const result = await runSearch(query({ mode: 'keyword', keywordType: '2', keyword: 'intro' }), capped.deps);
    expect(result).toMatchObject({ truncated: true, truncatedIn: [], upstreamRequests: 1 });
    expect(result.courses).toHaveLength(ROW_CAP);

    const small = fakeYonsei(make(20, () => ({ college: 'A', department: 'A1', credits: 3, grade: '1' })));
    expect((await runSearch(query({ mode: 'keyword', keywordType: '2', keyword: 'intro' }), small.deps)).truncated).toBe(false);
  });

  it('never treats the uncapped English/online modes as truncated', async () => {
    const yonsei = fakeYonsei(make(2166, () => ({ college: 'A', department: 'A1', credits: 3, grade: '1' })), Infinity);
    const result = await runSearch(query({ mode: 'english' }), yonsei.deps);
    expect(result).toMatchObject({ truncated: false, upstreamRequests: 1 });
    expect(result.courses).toHaveLength(2166);
  });

  it('merges cross-listed sections found by different sub-queries', async () => {
    const sections = [
      ...make(110, () => ({ college: 'A', department: 'A1', credits: 3, grade: '1' }), 'P'),
      ...make(100, () => ({ college: 'A', department: 'A2', credits: 3, grade: '1' }), 'Q'),
      { code: 'SHARED', college: 'A', department: 'A1', credits: 3, grade: '1' },
      { code: 'SHARED', college: 'B', department: 'B1', credits: 3, grade: '2' },
    ];
    const yonsei = fakeYonsei(sections);
    const result = await runSearch(query(), yonsei.deps);
    const shared = result.courses.filter((c) => c.code === 'SHARED');
    expect(shared).toHaveLength(1);
    expect(shared[0]?.listings.map((l) => l.departmentCode).sort()).toEqual(['A1', 'B1']);
    expect(result.courses).toHaveLength(211);
    expect(result.truncated).toBe(false);
  });

  it('emits progress and de-duplicated batches as sub-queries finish', async () => {
    const sections = [
      ...make(150, () => ({ college: 'A', department: 'A1', credits: 3, grade: '1' }), 'A'),
      ...make(120, () => ({ college: 'B', department: 'B1', credits: 3, grade: '1' }), 'B'),
    ];
    const yonsei = fakeYonsei(sections);
    const progress: CourseStreamProgress[] = [];
    const batches: Course[][] = [];
    const result = await runSearch(query(), yonsei.deps, {
      onProgress: (p) => progress.push({ ...p }),
      onBatch: (courses) => batches.push(courses),
    });

    const streamed = batches.flat();
    expect(streamed).toHaveLength(270);
    expect(new Set(streamed.map((c) => c.id)).size).toBe(270); // no course is sent twice
    expect(new Set(streamed.map((c) => c.id))).toEqual(new Set(result.courses.map((c) => c.id)));
    expect(batches.length).toBeGreaterThanOrEqual(2);

    expect(progress[0]).toEqual({ completed: 0, total: 1, label: 'Course list' });
    expect(progress.at(-1)).toMatchObject({ completed: 3, total: 3 });
    for (const p of progress) expect(p.completed).toBeLessThanOrEqual(p.total);
    for (let i = 1; i < progress.length; i++) {
      expect(progress[i]!.completed).toBeGreaterThanOrEqual(progress[i - 1]!.completed);
      expect(progress[i]!.total).toBeGreaterThanOrEqual(progress[i - 1]!.total);
    }
    expect(progress.map((p) => p.label)).toEqual(expect.arrayContaining(['College A', 'College B']));
  });

  it('labels department sub-queries with their college', async () => {
    const sections = make(260, (i) => ({ college: 'A', department: i % 2 ? 'A1' : 'A2', credits: 3, grade: '1' }));
    const labels: string[] = [];
    await runSearch(query(), fakeYonsei(sections).deps, { onProgress: (p) => labels.push(p.label) });
    expect(labels).toContain('College A › Dept A1');
  });

  it('respects the concurrency limit', async () => {
    const sections = Array.from({ length: 12 }, (_, college) =>
      make(30, () => ({ college: `K${college}`, department: `D${college}`, credits: 3, grade: '1' }), `K${college}_`),
    ).flat();
    const yonsei = fakeYonsei(sections);
    const result = await runSearch(query(), { ...yonsei.deps, concurrency: 3 });
    expect(result.courses).toHaveLength(360);
    expect(result.upstreamRequests).toBe(13);
    expect(yonsei.maxRunning()).toBe(3);
  });

  it('fails as a whole when a sub-query fails, and stops sending requests', async () => {
    const sections = Array.from({ length: 30 }, (_, college) =>
      make(10, () => ({ college: `K${college}`, department: `D${college}`, credits: 3, grade: '1' }), `K${college}_`),
    ).flat();
    const yonsei = fakeYonsei(sections);
    let calls = 0;
    const deps: SearchDeps = {
      ...yonsei.deps,
      concurrency: 2,
      search: async (cond) => {
        calls++;
        if (cond.univCd === 'K3') throw new Error('upstream down');
        return yonsei.deps.search(cond);
      },
    };
    await expect(runSearch(query(), deps)).rejects.toThrow('upstream down');
    const callsAtFailure = calls;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(calls).toBe(callsAtFailure);
    expect(calls).toBeLessThan(31);
  });

  it('sorts the result by full course code', async () => {
    const yonsei = fakeYonsei([
      { code: 'ZZZ1', college: 'A', department: 'A1', credits: 3, grade: '1' },
      { code: 'AAA1', college: 'A', department: 'A1', credits: 3, grade: '1' },
      { code: 'MMM1', college: 'A', department: 'A1', credits: 3, grade: '1' },
    ]);
    expect((await runSearch(query(), yonsei.deps)).courses.map((c) => c.code)).toEqual(['AAA1', 'MMM1', 'ZZZ1']);
  });
});
