/**
 * Application logic behind the /api endpoints: upstream calls + normalisation
 * + caching. HTTP concerns live in http.ts.
 */
import type {
  CategoriesResponse,
  CodeItem,
  CollegesResponse,
  Course,
  CourseRef,
  CoursesResponse,
  CourseStreamProgress,
  DepartmentsResponse,
  DescriptionResponse,
  EquivalentsResponse,
  MetaResponse,
  MileageRankRow,
  MileageRanksResponse,
  MileageResponse,
  MileageTerm,
  NotesResponse,
  SyllabusFileResponse,
} from '../../shared/types.ts';
import { DiskCache, cacheKey } from './cache.ts';
import type { CacheResult } from './cache.ts';
import { TTL } from './config.ts';
import { str, toCodeItems, toEquivalents, toMileageRank, toMileageResult, toNotes } from './normalize.ts';
import { ANY_GRADE, runSearch } from './search.ts';
import type { SearchResult } from './search.ts';
import { KEYWORD_TYPES } from './validate.ts';
import type { NormalizedCourseQuery } from './validate.ts';
import type { AttachmentLink, SectionParams, Upstream } from './yonsei/api.ts';
import { BASE_URL, YonseiError } from './yonsei/client.ts';

export interface CourseStreamEvents {
  onProgress?(progress: CourseStreamProgress): void;
  onBatch?(courses: Course[]): void;
}

type JobEvent = { type: 'progress'; progress: CourseStreamProgress } | { type: 'batch'; courses: Course[] };

/** A running course search that several requests (JSON or SSE) can follow. */
interface SearchJob {
  events: JobEvent[];
  listeners: Set<(event: JobEvent) => void>;
  promise: Promise<{ result: SearchResult; fetchedAt: number }>;
}

type MetaLists = Omit<MetaResponse, 'features'>;

export interface ServiceOptions {
  /** Whether GET /api/syllabus works (reported in /api/meta). */
  syllabus?: boolean;
  now?: () => number;
  searchConcurrency?: number;
}

const sectionParams = (ref: CourseRef): SectionParams => ({
  syy: ref.year,
  smtDivCd: ref.semester,
  sysinstDivCd: ref.sysinst,
  subjtnb: ref.code,
  corseDvclsNo: ref.section,
  prctsCorseDvclsNo: ref.lab,
});

export class Service {
  readonly upstream: Upstream;
  readonly cache: DiskCache;
  private readonly syllabus: boolean;
  private readonly now: () => number;
  private readonly searchConcurrency: number;
  private readonly jobs = new Map<string, SearchJob>();
  private readonly fileLinks = new Map<string, { at: number; link: Promise<AttachmentLink> }>();

  constructor(upstream: Upstream, cache: DiskCache, options: ServiceOptions = {}) {
    this.upstream = upstream;
    this.cache = cache;
    this.syllabus = options.syllabus ?? false;
    this.now = options.now ?? Date.now;
    this.searchConcurrency = options.searchConcurrency ?? 4;
  }

  // ───────────────────────────── code lists ─────────────────────────────

  private metaLists(refresh = false): Promise<CacheResult<MetaLists>> {
    return this.cache.fetch('meta', {}, { ttlMs: TTL.codeLists, refresh }, async () => {
      const [term, semesters, grades, credits, campuses] = await Promise.all([
        this.upstream.defaultTerm(),
        this.upstream.semesterCodes(),
        this.upstream.codeList('SLES0880', 'dsHyDivCd'),
        this.upstream.codeList('SLES0890', 'dsCdt'),
        this.upstream.codeList('CSYS0220', 'dsCampsDivCd'),
      ]);
      return {
        defaultTerm: { year: term.syy, semester: term.smtDivCd },
        semesters: toCodeItems(semesters, 'code', 'fullNm'),
        grades: toCodeItems(grades, 'code', 'fullNm'),
        credits: toCodeItems(credits, 'code', 'fullNm'),
        campuses: toCodeItems(campuses, 'code', 'fullNm'),
        keywordTypes: KEYWORD_TYPES.map((type) => ({ ...type })),
      };
    });
  }

  async meta(refresh = false): Promise<CacheResult<MetaResponse>> {
    const result = await this.metaLists(refresh);
    return { ...result, value: { ...result.value, features: { syllabus: this.syllabus } } };
  }

  categories(year: string, semester: string, refresh = false): Promise<CacheResult<CategoriesResponse>> {
    return this.cache.fetch('categories', { year, semester }, { ttlMs: TTL.codeLists, refresh }, async () => ({
      categories: toCodeItems(await this.upstream.categories(year, semester), 'deptCd', 'deptNm'),
    }));
  }

  colleges(year: string, semester: string, category: string, refresh = false): Promise<CacheResult<CollegesResponse>> {
    return this.cache.fetch('colleges', { year, semester, category }, { ttlMs: TTL.codeLists, refresh }, async () => ({
      colleges: toCodeItems(await this.upstream.colleges(year, semester, category), 'deptCd', 'deptNm'),
    }));
  }

  departments(year: string, semester: string, category: string, college: string, refresh = false): Promise<CacheResult<DepartmentsResponse>> {
    return this.cache.fetch('departments', { year, semester, category, college }, { ttlMs: TTL.codeLists, refresh }, async () => ({
      departments: toCodeItems(await this.upstream.departments(year, semester, category, college), 'deptCd', 'deptNm'),
    }));
  }

  // ─────────────────────────────── courses ───────────────────────────────

  private startJob(key: string, query: NormalizedCourseQuery): SearchJob {
    const job: SearchJob = { events: [], listeners: new Set(), promise: undefined as never };
    const publish = (event: JobEvent) => {
      job.events.push(event);
      for (const listener of job.listeners) listener(event);
    };
    const withoutAll = (items: CodeItem[]) => items.filter((item) => item.code !== '%');
    job.promise = (async () => {
      const result = await runSearch(
        query,
        {
          search: (cond) => this.upstream.search(cond),
          colleges: async (y, s, category) => (await this.colleges(y, s, category)).value.colleges,
          departments: async (y, s, category, college) => (await this.departments(y, s, category, college)).value.departments,
          creditOptions: async () => withoutAll((await this.metaLists()).value.credits),
          gradeOptions: async () => {
            const grades = withoutAll((await this.metaLists()).value.grades);
            return grades.some((grade) => grade.code === ANY_GRADE.code) ? grades : [ANY_GRADE, ...grades];
          },
          concurrency: this.searchConcurrency,
        },
        {
          onProgress: (progress) => publish({ type: 'progress', progress }),
          onBatch: (courses) => publish({ type: 'batch', courses }),
          onCapped: (label) => console.warn(`[courses] still capped at Yonsei's row limit after every split: ${label}`),
        },
      );
      const fetchedAt = this.now();
      await this.cache.write(key, 'courses', query as unknown as Record<string, unknown>, result, fetchedAt);
      return { result, fetchedAt };
    })();
    this.jobs.set(key, job);
    const forget = () => {
      if (this.jobs.get(key) === job) this.jobs.delete(key);
    };
    job.promise.then(forget, forget);
    return job;
  }

  /**
   * Runs (or joins, or answers from cache) a course search. `events` receive
   * progress and batches of courses. A course is sent when it is first seen;
   * a running search can still add department listings to it afterwards, so
   * the courses that changed are sent once more at the end. Merged by id, the
   * batches equal the response's `courses`.
   */
  async courses(query: NormalizedCourseQuery, refresh = false, events: CourseStreamEvents = {}): Promise<CoursesResponse> {
    const key = cacheKey('courses', query as unknown as Record<string, unknown>);
    /** Course id → number of listings it had when it was sent. */
    const delivered = new Map<string, number>();
    const deliver = (courses: Course[]) => {
      const fresh = courses.filter((course) => delivered.get(course.id) !== course.listings.length);
      for (const course of fresh) delivered.set(course.id, course.listings.length);
      if (fresh.length > 0) events.onBatch?.(fresh);
    };
    const respond = (result: SearchResult, fetchedAt: number, fromCache: boolean): CoursesResponse => {
      deliver(result.courses);
      return {
        courses: result.courses,
        truncated: result.truncated,
        ...(result.truncatedIn.length > 0 ? { truncatedIn: result.truncatedIn } : {}),
        fetchedAt: new Date(fetchedAt).toISOString(),
        fromCache,
        upstreamRequests: result.upstreamRequests,
      };
    };

    const entry = await this.cache.read<SearchResult>(key);
    let job = this.jobs.get(key);
    if (!job) {
      if (entry && !refresh && this.cache.isFresh(entry, TTL.search)) {
        events.onProgress?.({ completed: 1, total: 1, label: 'Cached result' });
        return respond(entry.value, entry.savedAt, true);
      }
      job = this.startJob(key, query);
    }

    const listener = (event: JobEvent) => {
      if (event.type === 'progress') events.onProgress?.(event.progress);
      else deliver(event.courses);
    };
    for (const event of [...job.events]) listener(event);
    job.listeners.add(listener);
    try {
      const { result, fetchedAt } = await job.promise;
      return respond(result, fetchedAt, false);
    } catch (error) {
      if (entry) {
        console.warn(`[courses] serving stale result (${error instanceof Error ? error.message : error})`);
        return respond(entry.value, entry.savedAt, true);
      }
      throw error;
    } finally {
      job.listeners.delete(listener);
    }
  }

  // ─────────────────────────────── details ───────────────────────────────

  description(q: { year: string; semester: string; sysinst: string; code: string; name: string }, refresh = false): Promise<CacheResult<DescriptionResponse>> {
    // Yonsei answers with nothing unless the name matches the course; code and term decide it, so it is not part of the cache key.
    const { name, ...keyParams } = q;
    return this.cache.fetch('description', keyParams, { ttlMs: TTL.details, refresh }, async () => ({
      description: (
        await this.upstream.description({ syy: q.year, smtDivCd: q.semester, sysinstDivCd: q.sysinst, subjtnb: q.code, subjtNm: name })
      ).trim(),
    }));
  }

  notes(ref: CourseRef, refresh = false): Promise<CacheResult<NotesResponse>> {
    return this.cache.fetch('notes', { ...ref }, { ttlMs: TTL.details, refresh }, async () => ({
      notes: toNotes(await this.upstream.notes(sectionParams(ref))),
    }));
  }

  async equivalents(q: { sysinst: string; code: string; equivalentCode: string }, refresh = false): Promise<CacheResult<EquivalentsResponse>> {
    if (q.equivalentCode === '') {
      // No equivalence group → nothing to look up.
      return { value: { courses: [] }, fetchedAt: this.now(), fromCache: false, stale: false };
    }
    return this.cache.fetch('equivalents', { ...q }, { ttlMs: TTL.details, refresh }, async () => ({
      courses: toEquivalents(await this.upstream.equivalents({ sysinstDivCd: q.sysinst, usubjtnb: q.equivalentCode, subjtnb: q.code })),
    }));
  }

  mileage(ref: CourseRef, refresh = false): Promise<CacheResult<MileageResponse>> {
    return this.cache.fetch('mileage', { ...ref }, { ttlMs: TTL.details, refresh }, async () => {
      const section = sectionParams(ref);
      const termRows = await this.upstream.mileageTerms(section);
      // The upstream client keeps these within the global concurrency limit.
      const terms = await Promise.all(
        termRows.map(async (row): Promise<MileageTerm | null> => {
          const year = str(row.syy);
          const semester = str(row.smtDivCd);
          if (!year || !semester) return null;
          const results = await this.upstream.mileageResult({ ...section, syy: year, smtDivCd: semester });
          return { year, semester, name: str(row.fullNm) ?? `${year}-${semester}`, results: results.map(toMileageResult) };
        }),
      );
      return { terms: terms.filter((term): term is MileageTerm => term !== null) };
    });
  }

  mileageRanks(ref: CourseRef, refresh = false): Promise<CacheResult<MileageRanksResponse>> {
    return this.cache.fetch('mileage-ranks', { ...ref }, { ttlMs: TTL.details, refresh }, async () => ({
      rows: (await this.upstream.mileageRanks(sectionParams(ref)))
        .map(toMileageRank)
        .filter((row): row is MileageRankRow => row !== null)
        .sort((a, b) => a.rank - b.rank),
    }));
  }

  // ───────────────────────────── syllabus files ─────────────────────────────

  /**
   * Download link for a file uploaded with a syllabus. Links expire, so they
   * are kept in memory for a short while only and never served stale.
   */
  syllabusFileLink(id: string): Promise<AttachmentLink> {
    const now = this.now();
    for (const [key, entry] of this.fileLinks) {
      if (now - entry.at >= TTL.fileLink) this.fileLinks.delete(key);
    }
    const known = this.fileLinks.get(id);
    if (known) return known.link;
    const link = this.upstream.attachmentLink(id).then((found) => {
      // The browser is sent to this address, so it has to be Yonsei's own.
      let url: URL | null = null;
      try {
        url = new URL(found.url);
      } catch {
        // handled below
      }
      if (!url || url.protocol !== 'https:' || url.origin !== BASE_URL) throw new YonseiError('Yonsei returned an unexpected download link');
      return { fileName: found.fileName, url: url.toString() };
    });
    this.fileLinks.set(id, { at: now, link });
    link.catch(() => {
      if (this.fileLinks.get(id)?.link === link) this.fileLinks.delete(id);
    });
    return link;
  }

  /** Name of a file uploaded with a syllabus. */
  syllabusFile(id: string, refresh = false): Promise<CacheResult<SyllabusFileResponse>> {
    return this.cache.fetch('syllabus-file', { id }, { ttlMs: TTL.details, refresh }, async () => ({
      fileName: (await this.syllabusFileLink(id)).fileName,
    }));
  }
}
