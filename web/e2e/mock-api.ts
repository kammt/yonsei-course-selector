import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page, Route } from '@playwright/test';
import type { Course, CoursesResponse, MetaResponse } from '../../shared/types';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = <T>(name: string): T => JSON.parse(fs.readFileSync(path.join(here, 'fixtures', `${name}.json`), 'utf8')) as T;

export const meta = fixture<MetaResponse>('meta');
export const english = fixture<CoursesResponse>('courses-english');
export const browse = fixture<CoursesResponse>('courses-browse');

/** One fixture course has a file uploaded with its syllabus (the recorded fixtures predate that field). */
export const FILE_COURSE = 'ISM6011-01-00';
export const FILE_ID = '9cb8fbe11be6469b9121f65a440f0946';
for (const c of english.courses) c.syllabusFileId = c.fullCode === FILE_COURSE ? FILE_ID : null;

/** The localStorage key of the app (src/lib/storage.ts). */
export const STORAGE_KEY = 'yonsei-course-planner:v1';

export interface MockOptions {
  /** Courses returned for English mode in the default (upcoming) term 2027/10. Default: none. */
  upcomingCourses?: number;
  /** Multiply the English list to this many rows (ids stay unique) to exercise virtualisation. */
  bigList?: number;
  /** Make browse and keyword searches report Yonsei's 200-row cap. */
  truncated?: boolean;
  /** With `truncated`: the departments the server names as incomplete (CoursesResponse.truncatedIn). */
  truncatedIn?: string[];
  /**
   * Stream like the real fan-out: the first batches carry each course with its first listing only,
   * a last batch sends the cross-listed ones again, complete.
   */
  lateListings?: boolean;
  /** Hold back the course stream of these terms ("2026-20") for so many milliseconds. */
  slowTerms?: Record<string, number>;
  /** Fail the course stream with this message (as an SSE `error` event). */
  streamError?: string;
  /** Respond to these /api paths with a 500 `{ error }`. */
  failPaths?: string[];
  /** Override meta.features.syllabus. */
  syllabus?: boolean;
}

export interface MockApi {
  /** Every mocked request, as "path?query". */
  calls: string[];
  callsTo: (pathname: string) => URL[];
}

const retermed = (courses: Course[], year: string, semester: string, termName: string): Course[] =>
  courses.map((c) => ({ ...c, year, semester, termName, id: `${year}-${semester}-${c.code}-${c.section}-${c.lab}` }));

function enlarge(courses: Course[], size: number): Course[] {
  const out: Course[] = [];
  for (let copy = 0; out.length < size; copy++) {
    for (const c of courses) {
      if (out.length >= size) break;
      if (copy === 0) out.push(c);
      else {
        const code = `${c.code}X${copy}`;
        out.push({ ...c, code, fullCode: `${code}-${c.section}-${c.lab}`, id: `${c.year}-${c.semester}-${code}-${c.section}-${c.lab}` });
      }
    }
  }
  return out;
}

function sse(events: [string, unknown][]): string {
  return events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
}

/** Mock every /api/** request with the recorded fixtures. Call before page.goto(). */
export async function mockApi(page: Page, options: MockOptions = {}): Promise<MockApi> {
  const calls: string[] = [];
  const seen = new Set<string>();

  const coursesFor = (url: URL): Pick<CoursesResponse, 'courses' | 'truncated' | 'truncatedIn' | 'upstreamRequests'> => {
    const capped = options.truncated === true;
    const cap = { truncated: capped, ...(capped && options.truncatedIn ? { truncatedIn: options.truncatedIn } : {}) };
    const q = url.searchParams;
    const term = `${q.get('year')}-${q.get('semester')}`;
    const mode = q.get('mode');
    let courses: Course[] = [];
    if (mode === 'english') {
      if (term === '2026-20') courses = options.bigList ? enlarge(english.courses, options.bigList) : english.courses;
      else if (term === '2026-10') courses = retermed(english.courses.slice(0, 120), '2026', '10', '2026-1st Semester');
      else if (term === '2027-10') courses = retermed(english.courses.slice(0, options.upcomingCourses ?? 0), '2027', '10', '2027-1st Semester');
    } else if (mode === 'browse') {
      if (term === '2026-20') {
        const text = (q.get('totalSearch') ?? '').toLowerCase();
        courses = browse.courses.filter((c) => !text || c.name.toLowerCase().includes(text));
      }
      return { courses, ...cap, upstreamRequests: 4 };
    } else if (mode === 'keyword') {
      const kw = (q.get('keyword') ?? '').toLowerCase();
      const field = q.get('keywordType') === '3' ? 'professor' : q.get('keywordType') === '1' ? 'code' : 'name';
      if (term === '2026-20') courses = english.courses.filter((c) => (c[field] ?? '').toLowerCase().includes(kw));
      return { courses, ...cap, upstreamRequests: 1 };
    }
    return { courses, truncated: false, upstreamRequests: 1 };
  };

  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

  // A predicate, not a glob: '**/api/**' would also catch the dev server's /src/api/*.ts modules.
  // On the context, so that pages opened by the app (the syllabus tab) are mocked too.
  await page.context().route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    calls.push(pathname + url.search);

    if (options.failPaths?.includes(pathname)) return json(route, { error: `Yonsei did not answer (${pathname}).` }, 500);

    switch (pathname) {
      case '/api/meta':
        return json(route, options.syllabus === undefined ? meta : { ...meta, features: { syllabus: options.syllabus } });
      case '/api/categories':
        return json(route, fixture('categories'));
      case '/api/colleges':
        return json(route, fixture('colleges'));
      case '/api/departments':
        return json(route, fixture('departments'));
      case '/api/course/description':
        return json(route, fixture('description'));
      case '/api/course/notes':
        return json(route, fixture('notes'));
      case '/api/course/equivalents':
        return json(route, fixture('equivalents'));
      case '/api/course/mileage':
        return json(route, fixture('mileage'));
      case '/api/course/mileage/ranks':
        return json(route, fixture('mileage-ranks'));
      case '/api/syllabus':
        return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Syllabus</title><h1>Syllabus (mock)</h1>' });
      case '/api/syllabus/file':
        return json(route, { fileName: 'Syllabus_Fall_26.pdf' });
      case '/api/syllabus/file/open':
        // The real server redirects to Yonsei; the mock stays on this origin.
        return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>File</title><h1>Syllabus file (mock)</h1>' });
      case '/api/courses/stream': {
        if (url.searchParams.get('mode') === 'browse' && !url.searchParams.get('category')) {
          return json(route, { error: 'category is required in browse mode' }, 400);
        }
        const refresh = url.searchParams.get('refresh') === '1';
        url.searchParams.delete('refresh');
        const key = url.searchParams.toString();
        const fromCache = !refresh && seen.has(key);
        seen.add(key);
        const { courses, ...result } = coursesFor(url);
        const done = { ...result, fetchedAt: english.fetchedAt, fromCache };
        const delay = options.slowTerms?.[`${url.searchParams.get('year')}-${url.searchParams.get('semester')}`];
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));

        const events: [string, unknown][] = [];
        if (options.streamError) {
          events.push(['progress', { completed: 0, total: 3, label: 'Graduate School of International Studies' }]);
          events.push(['batch', { courses: courses.slice(0, 20) }]);
          events.push(['error', { error: options.streamError }]);
        } else {
          const size = 250;
          const total = Math.max(1, Math.ceil(courses.length / size));
          const early = (c: Course): Course => (options.lateListings ? { ...c, listings: c.listings.slice(0, 1) } : c);
          for (let i = 0; i < total; i++) {
            events.push(['progress', { completed: i, total, label: `Part ${i + 1} of ${total}` }]);
            events.push(['batch', { courses: courses.slice(i * size, (i + 1) * size).map(early) }]);
          }
          if (options.lateListings) events.push(['batch', { courses: courses.filter((c) => c.listings.length > 1) }]);
          events.push(['progress', { completed: total, total, label: 'Done' }]);
          events.push(['done', { ...done, count: courses.length }]);
        }
        return route.fulfill({
          status: 200,
          headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' },
          body: sse(events),
        });
      }
      default:
        return json(route, { error: `No mock for ${pathname}` }, 404);
    }
  });

  return {
    calls,
    callsTo: (pathname) => calls.map((c) => new URL(c, 'http://mock')).filter((u) => u.pathname === pathname),
  };
}

/**
 * Start the app on 2026 / 2nd semester (the term the fixtures were recorded for) by seeding
 * localStorage — only if nothing is stored yet, so that reloads keep what the test did.
 */
export async function seedTerm(page: Page, state: Record<string, unknown> = {}): Promise<void> {
  await page.addInitScript(
    ([key, value]) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
    },
    [STORAGE_KEY, JSON.stringify({ version: 1, term: { year: '2026', semester: '20' }, ...state })] as const,
  );
}

export const course = (fullCode: string): Course => {
  const found = english.courses.find((c) => c.fullCode === fullCode);
  if (!found) throw new Error(`No fixture course ${fullCode}`);
  return found;
};
