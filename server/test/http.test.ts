import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CategoriesResponse,
  Course,
  CoursesResponse,
  CourseStreamBatch,
  CourseStreamDone,
  CourseStreamProgress,
  MetaResponse,
  MileageRanksResponse,
  MileageResponse,
} from '../../shared/types.ts';
import { DiskCache } from '../src/cache.ts';
import { TTL } from '../src/config.ts';
import { createApp } from '../src/http.ts';
import { Service } from '../src/service.ts';
import { SyllabusBuilder, reportTemplate } from '../src/syllabus.ts';
import { YonseiError } from '../src/yonsei/client.ts';
import type { RawRow, SearchCond, SectionParams, Upstream } from '../src/yonsei/api.ts';
import { sample, tempDir } from './helpers.ts';

const ENGLISH: RawRow[] = sample('s_eng_all.json').dsSles251;
const ABROAD: RawRow[] = sample('s_abroad_ug.json').dsSles251;

const FILE_ID = '9cb8fbe11be6469b9121f65a440f0946';
const FILE_LINK = 'https://underwood1.yonsei.ac.kr/com/cmsv/FileCtr/fileExtentalDownload.do?info=a%2Bb%2Fc%3D';

/** A scripted Yonsei: answers from the recorded samples and counts every call. */
class FakeUpstream implements Upstream {
  calls: Record<string, number> = {};
  searches: SearchCond[] = [];
  failSearch: Error | null = null;
  failAll: Error | null = null;
  /** Lets a test hold searches back until it releases them. */
  gate: Promise<void> | null = null;
  /** Makes "College Two" of the `big` category impossible to split below the row cap. */
  cappedCollege = false;

  private count(name: string): void {
    this.calls[name] = (this.calls[name] ?? 0) + 1;
    if (this.failAll) throw this.failAll;
  }
  get total(): number {
    return Object.values(this.calls).reduce((a, b) => a + b, 0);
  }

  async defaultTerm() {
    this.count('defaultTerm');
    return { syy: '2027', smtDivCd: '10' };
  }
  async semesterCodes() {
    this.count('semesterCodes');
    return sample('smt.json').dsSmtDivCd as RawRow[];
  }
  async codeList(cmmnCd: string) {
    this.count(`codeList:${cmmnCd}`);
    const file = sample(`code_${cmmnCd}.json`);
    return Object.values(file)[0] as RawRow[];
  }
  async categories() {
    this.count('categories');
    return [
      { deptCd: 's1', deptNm: 'Undergraduate Programs (Sinchon/International Campus)' },
      { deptCd: 's3', deptNm: 'Graduate Programs (Sinchon/International Campus)' },
    ];
  }
  async colleges(_y: string, _s: string, category: string) {
    this.count('colleges');
    if (category === 'big') return [{ deptCd: 'c1', deptNm: 'College One' }, { deptCd: 'c2', deptNm: 'College Two' }];
    return sample('univ_s3_2026_20.json').dsUnivCd as RawRow[];
  }
  async departments() {
    this.count('departments');
    if (this.cappedCollege) return [];
    return sample('facly_s1125.json').dsFaclyCd as RawRow[];
  }
  async search(cond: SearchCond) {
    this.count('search');
    this.searches.push(cond);
    if (this.gate) await this.gate;
    if (this.failSearch) throw this.failSearch;
    if (cond.searchGbn === '3') return ENGLISH;
    if (cond.searchGbn === '4') return ENGLISH.slice(0, 5);
    if (cond.searchGbn === '2') return ENGLISH.filter((row) => String(row.subjtnb).includes(cond.kwd ?? '')).slice(0, 200);
    if (cond.campsBusnsCd === 'big') {
      // 300 sections spread over two colleges; the unfiltered query is capped.
      if (!cond.univCd) return ENGLISH.slice(0, 200);
      if (cond.univCd === 'c1') return ENGLISH.slice(0, 150);
      // College Two has no departments here; with `cappedCollege` it cannot be split at all.
      if (this.cappedCollege) return ENGLISH.slice(150, 350);
      return ENGLISH.slice(150, 300);
    }
    return ABROAD;
  }
  async description() {
    this.count('description');
    return `  ${sample('d_desc.json')._METADATA_.result}  `;
  }
  async notes() {
    this.count('notes');
    return sample('d_notes.json').dsSles261 as RawRow[];
  }
  async equivalents() {
    this.count('equivalents');
    return sample('d_same.json').dsSles086 as RawRow[];
  }
  async mileageTerms() {
    this.count('mileageTerms');
    return sample('d_mlgsmt.json').dsSyySmtDivCd as RawRow[];
  }
  mileageTermsAsked: string[] = [];
  async mileageResult(p: SectionParams) {
    this.count('mileageResult');
    this.mileageTermsAsked.push(p.syy + p.smtDivCd);
    return p.syy === '2026' && p.smtDivCd === '20' ? (sample('d_mlg.json').dsSles251 as RawRow[]) : [];
  }
  async mileageRanks() {
    this.count('mileageRanks');
    return [...(sample('d_mlgrank.json').dsSles440 as RawRow[])].reverse();
  }
  async baseInfo() {
    this.count('baseInfo');
    return { gdmBaseInfo: { reportDataServerUrl: 'https://underwood1.yonsei.ac.kr/report/createJSPReport.jsp' } };
  }
  async encryptForReport(value: string) {
    this.count('encryptForReport');
    return `ENC(${value})`;
  }
  /** What Yonsei answers with for an uploaded file; a test can swap it. */
  attachment: { fileName: string | null; url: string } = { fileName: 'Syllabus Fall 26.pdf', url: FILE_LINK };
  attachmentsAsked: string[] = [];
  async attachmentLink(attflUuid: string) {
    this.count('attachmentLink');
    this.attachmentsAsked.push(attflUuid);
    return { ...this.attachment };
  }
}

interface Harness {
  upstream: FakeUpstream;
  service: Service;
  server: http.Server;
  base: string;
  port: number;
  dir: string;
  clock: { now: number };
  get(pathAndQuery: string, init?: RequestInit): Promise<Response>;
  json<T = any>(pathAndQuery: string): Promise<{ status: number; body: T; headers: Headers }>;
}

async function start(options: { syllabus?: boolean; webDist?: string } = {}): Promise<Harness> {
  const dir = tempDir();
  const clock = { now: Date.parse('2026-12-01T03:00:00Z') };
  const upstream = new FakeUpstream();
  const service = new Service(upstream, new DiskCache(path.join(dir, 'cache'), () => clock.now), {
    syllabus: options.syllabus ?? false,
    now: () => clock.now,
  });
  const syllabus = new SyllabusBuilder(service, () => clock.now);
  const server = createApp({
    service,
    webDist: options.webDist ?? path.join(dir, 'no-dist'),
    syllabusPage: options.syllabus ? (params) => syllabus.page(params) : null,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const get = (pathAndQuery: string, init?: RequestInit) => fetch(base + pathAndQuery, init);
  return {
    upstream,
    service,
    server,
    base,
    port,
    dir,
    clock,
    get,
    async json(pathAndQuery) {
      const response = await get(pathAndQuery);
      return { status: response.status, body: (await response.json()) as never, headers: response.headers };
    },
  };
}

/** A GET that fetch() cannot send: an unnormalised path and/or a forged Host header. */
function rawGet(port: number, rawPath: string, host?: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, path: rawPath, headers: host ? { Host: host } : {} }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => (body += chunk));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
    });
    request.on('error', reject);
    request.end();
  });
}

interface SseEvent {
  event: string;
  data: any;
}
function parseSse(text: string): SseEvent[] {
  return text
    .split('\n\n')
    .map((block) => block.split('\n').filter((line) => !line.startsWith(':')))
    .filter((lines) => lines.length > 0 && lines.some((line) => line !== ''))
    .map((lines) => ({
      event: lines.find((line) => line.startsWith('event: '))!.slice(7),
      data: JSON.parse(lines.find((line) => line.startsWith('data: '))!.slice(6)),
    }));
}

const REF = 'year=2026&semester=20&sysinst=H1&code=CLC3101&section=01&lab=00';

let h: Harness;
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  h.server.closeAllConnections();
  await new Promise((resolve) => h.server.close(resolve));
  fs.rmSync(h.dir, { recursive: true, force: true });
});

describe('code list endpoints', () => {
  it('GET /api/meta has the contract shape and is cached', async () => {
    h = await start();
    const first = await h.json<MetaResponse>('/api/meta');
    expect(first.status).toBe(200);
    expect(first.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(first.headers.get('x-cache')).toBe('MISS');
    expect(first.body.defaultTerm).toEqual({ year: '2027', semester: '10' });
    expect(first.body.semesters).toEqual([
      { code: '10', name: '1st Semester' },
      { code: '11', name: 'Summer Semester' },
      { code: '20', name: '2nd Semester' },
      { code: '21', name: 'Winter Semester' },
    ]);
    expect(first.body.grades[0]).toEqual({ code: '%', name: 'whole grade' });
    expect(first.body.credits.map((c) => c.code)).toEqual(['%', '1', '2', '3', '*']);
    expect(first.body.campuses[0]).toEqual({ code: 'S', name: 'Sinchon Campus' });
    expect(first.body.keywordTypes.map((k) => k.code)).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(first.body.features).toEqual({ syllabus: false });
    expect(Object.keys(first.body).sort()).toEqual(['campuses', 'credits', 'defaultTerm', 'features', 'grades', 'keywordTypes', 'semesters']);

    const calls = h.upstream.total;
    const second = await h.json<MetaResponse>('/api/meta');
    expect(second.headers.get('x-cache')).toBe('HIT');
    expect(second.headers.get('x-fetched-at')).toBe('2026-12-01T03:00:00.000Z');
    expect(second.body).toEqual(first.body);
    expect(h.upstream.total).toBe(calls);

    await h.json('/api/meta?refresh=1');
    expect(h.upstream.total).toBe(calls * 2);
  });

  it('reports the syllabus feature when it is enabled', async () => {
    h = await start({ syllabus: true });
    expect((await h.json<MetaResponse>('/api/meta')).body.features.syllabus).toBe(true);
  });

  it('GET /api/categories, /api/colleges, /api/departments', async () => {
    h = await start();
    const categories = await h.json<CategoriesResponse>('/api/categories?year=2026&semester=20');
    expect(categories.body).toEqual({
      categories: [
        { code: 's1', name: 'Undergraduate Programs (Sinchon/International Campus)' },
        { code: 's3', name: 'Graduate Programs (Sinchon/International Campus)' },
      ],
    });
    const colleges = await h.json('/api/colleges?year=2026&semester=20&category=s3');
    expect(colleges.body.colleges).toHaveLength(20);
    expect(colleges.body.colleges[0]).toEqual({ code: 's3201', name: 'Graduate School' });
    const departments = await h.json('/api/departments?year=2026&semester=20&category=s1&college=s1125');
    expect(departments.body.departments).toHaveLength(18);
    expect(departments.body.departments[0]).toEqual({ code: '1011', name: 'Common Curriculum (Sinchon Campus)' });

    // cached per parameter set
    await h.json('/api/colleges?year=2026&semester=20&category=s3');
    await h.json('/api/colleges?year=2026&semester=10&category=s3');
    expect(h.upstream.calls.colleges).toBe(2);
  });

  it('expires code lists after 24 h', async () => {
    h = await start();
    await h.json('/api/categories?year=2026&semester=20');
    h.clock.now += TTL.codeLists - 1000;
    expect((await h.json('/api/categories?year=2026&semester=20')).headers.get('x-cache')).toBe('HIT');
    h.clock.now += 2000;
    expect((await h.json('/api/categories?year=2026&semester=20')).headers.get('x-cache')).toBe('MISS');
    expect(h.upstream.calls.categories).toBe(2);
  });
});

describe('GET /api/courses', () => {
  it('english mode returns normalised, de-duplicated courses and then serves from cache', async () => {
    h = await start();
    const first = await h.json<CoursesResponse>('/api/courses?mode=english&year=2026&semester=20');
    expect(first.status).toBe(200);
    expect(Object.keys(first.body).sort()).toEqual(['courses', 'fetchedAt', 'fromCache', 'truncated', 'upstreamRequests']);
    expect(first.body).toMatchObject({ truncated: false, fromCache: false, upstreamRequests: 1, fetchedAt: '2026-12-01T03:00:00.000Z' });
    const ids = first.body.courses.map((course) => course.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(100);
    expect(ids.length).toBeLessThanOrEqual(ENGLISH.length);
    expect(first.body.courses.reduce((n, course) => n + course.listings.length, 0)).toBeGreaterThan(ids.length);
    expect(h.upstream.searches).toEqual([{ syy: '2026', smtDivCd: '20', searchGbn: '3' }]);

    h.clock.now += 60_000;
    const second = await h.json<CoursesResponse>('/api/courses?semester=20&year=2026&mode=english');
    expect(second.headers.get('x-cache')).toBe('HIT');
    expect(second.body.fromCache).toBe(true);
    expect(second.body.fetchedAt).toBe(first.body.fetchedAt);
    expect(second.body.courses).toEqual(first.body.courses);
    expect(h.upstream.calls.search).toBe(1);

    // other filters are ignored in english mode → same cache entry
    await h.json('/api/courses?mode=english&year=2026&semester=20&category=s3&grade=2');
    expect(h.upstream.calls.search).toBe(1);

    const refreshed = await h.json<CoursesResponse>('/api/courses?mode=english&year=2026&semester=20&refresh=1');
    expect(refreshed.body.fromCache).toBe(false);
    expect(refreshed.body.fetchedAt).toBe('2026-12-01T03:01:00.000Z');
    expect(h.upstream.calls.search).toBe(2);
  });

  it('expires searches after 30 minutes', async () => {
    h = await start();
    await h.json('/api/courses?mode=online&year=2026&semester=20');
    h.clock.now += TTL.search - 1000;
    expect((await h.json<CoursesResponse>('/api/courses?mode=online&year=2026&semester=20')).body.fromCache).toBe(true);
    h.clock.now += 2000;
    expect((await h.json<CoursesResponse>('/api/courses?mode=online&year=2026&semester=20')).body.fromCache).toBe(false);
    expect(h.upstream.searches.map((s) => s.searchGbn)).toEqual(['4', '4']);
  });

  it('maps browse and keyword queries to Yonsei\'s search conditions', async () => {
    h = await start();
    await h.json('/api/courses?mode=browse&year=2026&semester=20&category=s3&college=s3201&department=0101&grade=2&credits=3&campus=S&totalSearch=data');
    await h.json('/api/courses?mode=browse&year=2026&semester=20&category=s3&grade=%25');
    await h.json('/api/courses?mode=keyword&year=2026&semester=20&keywordType=1&keyword=CLC');
    expect(h.upstream.searches).toEqual([
      { syy: '2026', smtDivCd: '20', searchGbn: '1', campsBusnsCd: 's3', univCd: 's3201', faclyCd: '0101', hy: '2', cdt: '3', campsDivCd: 'S', allKwd: 'data' },
      { syy: '2026', smtDivCd: '20', searchGbn: '1', campsBusnsCd: 's3', univCd: '', faclyCd: '', hy: '%', cdt: '%', campsDivCd: '', allKwd: '' },
      { syy: '2026', smtDivCd: '20', searchGbn: '2', kwdDivCd: '1', kwd: 'CLC' },
    ]);
  });

  it('fans out a capped browse query and reports the number of upstream requests', async () => {
    h = await start();
    const { body } = await h.json<CoursesResponse>('/api/courses?mode=browse&year=2026&semester=20&category=big');
    expect(body.upstreamRequests).toBe(3);
    expect(body.truncated).toBe(false);
    expect(h.upstream.searches.map((s) => s.univCd)).toEqual(['', 'c1', 'c2']);
    const expected = new Set(ENGLISH.slice(0, 300).map((r) => `${r.syy}-${r.smtDivCd}-${r.subjtnb}-${r.corseDvclsNo}-${r.prctsCorseDvclsNo}`));
    expect(new Set(body.courses.map((c) => c.id))).toEqual(expected);
    const codes = body.courses.map((c) => c.fullCode);
    expect(codes).toEqual([...codes].sort());
  });

  it('answers concurrent identical requests with a single upstream search', async () => {
    h = await start();
    let release!: () => void;
    h.upstream.gate = new Promise((resolve) => (release = resolve));
    const a = h.json<CoursesResponse>('/api/courses?mode=english&year=2026&semester=20');
    const b = h.json<CoursesResponse>('/api/courses?mode=english&year=2026&semester=20');
    await vi.waitFor(() => expect(h.upstream.calls.search).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 30));
    release();
    const [ra, rb] = await Promise.all([a, b]);
    expect(h.upstream.calls.search).toBe(1);
    expect(ra.body.courses.length).toBe(rb.body.courses.length);
    expect(ra.body.fromCache).toBe(false);
    expect(rb.body.fromCache).toBe(false);
  });

  it('serves the stale result when Yonsei fails, and 502 when there is none', async () => {
    h = await start();
    const first = await h.json<CoursesResponse>('/api/courses?mode=english&year=2026&semester=20');
    h.clock.now += 2 * TTL.search;
    h.upstream.failSearch = new YonseiError('Could not reach Yonsei (fetch failed)');
    const stale = await h.json<CoursesResponse>('/api/courses?mode=english&year=2026&semester=20');
    expect(stale.status).toBe(200);
    expect(stale.body.fromCache).toBe(true);
    expect(stale.body.fetchedAt).toBe(first.body.fetchedAt);
    expect(stale.body.courses).toEqual(first.body.courses);

    const failed = await h.json('/api/courses?mode=online&year=2026&semester=20');
    expect(failed.status).toBe(502);
    expect(failed.body).toEqual({ error: 'Could not reach Yonsei (fetch failed)' });
    h.upstream.failSearch = new YonseiError('Yonsei did not answer within 120 seconds', true);
    const slow = await h.json('/api/courses?mode=online&year=2026&semester=20');
    expect(slow.status).toBe(504);
    expect(slow.body).toEqual({ error: 'Yonsei did not answer within 120 seconds' });
    // nothing was cached for the failed search
    h.upstream.failSearch = null;
    expect((await h.json<CoursesResponse>('/api/courses?mode=online&year=2026&semester=20')).body.fromCache).toBe(false);
  });

  it('rejects invalid input with 400 { error } and never calls Yonsei', async () => {
    h = await start();
    for (const query of [
      '',
      'mode=english',
      'mode=english&year=26&semester=20',
      'mode=english&year=2026&semester=30',
      'mode=nope&year=2026&semester=20',
      'mode=browse&year=2026&semester=20',
      'mode=browse&year=2026&semester=20&category=s3&department=0101',
      'mode=browse&year=2026&semester=20&category=s3%27--',
      'mode=browse&year=2026&semester=20&category=s3&grade=x',
      'mode=keyword&year=2026&semester=20&keyword=abc',
      'mode=keyword&year=2026&semester=20&keywordType=9&keyword=abc',
      'mode=keyword&year=2026&semester=20&keywordType=1&keyword=a',
    ]) {
      for (const endpoint of ['/api/courses', '/api/courses/stream']) {
        const response = await h.get(`${endpoint}?${query}`);
        expect(response.status, `${endpoint}?${query}`).toBe(400);
        expect(response.headers.get('content-type')).toMatch(/^application\/json/);
        const body = (await response.json()) as { error: string };
        expect(Object.keys(body)).toEqual(['error']);
        expect(typeof body.error).toBe('string');
      }
    }
    expect(h.upstream.total).toBe(0);
  });
});

describe('GET /api/courses/stream', () => {
  it('streams progress, batches and done for a fan-out search', async () => {
    h = await start();
    const response = await h.get('/api/courses/stream?mode=browse&year=2026&semester=20&category=big');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    const events = parseSse(await response.text());

    expect(new Set(events.map((e) => e.event))).toEqual(new Set(['progress', 'batch', 'done']));
    expect(events.at(-1)!.event).toBe('done');
    const done = events.at(-1)!.data as CourseStreamDone;
    expect(Object.keys(done).sort()).toEqual(['count', 'fetchedAt', 'fromCache', 'truncated', 'upstreamRequests']);
    expect(done).toMatchObject({ truncated: false, fromCache: false, upstreamRequests: 3 });

    const progress = events.filter((e) => e.event === 'progress').map((e) => e.data as CourseStreamProgress);
    expect(progress[0]).toEqual({ completed: 0, total: 1, label: 'Course list' });
    expect(progress.at(-1)).toMatchObject({ completed: 3, total: 3 });
    expect(progress.map((p) => p.label)).toEqual(expect.arrayContaining(['College One', 'College Two']));
    for (const p of progress) expect(p.completed).toBeLessThanOrEqual(p.total);

    // Merged by id (a later version replaces an earlier one), the batches are
    // exactly the JSON response — including listings found by later sub-queries.
    const batches = events.filter((e) => e.event === 'batch').map((e) => (e.data as CourseStreamBatch).courses);
    const merged = new Map<string, Course>();
    for (const course of batches.flat()) merged.set(course.id, course);
    expect(merged.size).toBe(done.count);
    const full = await h.json<CoursesResponse>('/api/courses?mode=browse&year=2026&semester=20&category=big');
    expect(full.body.fromCache).toBe(true);
    expect(full.body.courses.length).toBe(done.count);
    for (const course of full.body.courses) expect(merged.get(course.id)).toEqual(course);

    // The fixture has sections that gained a listing after they were first
    // sent; only those are sent again, in the last batch.
    const first = new Map<string, Course>();
    for (const course of batches.flat()) if (!first.has(course.id)) first.set(course.id, course);
    const grew = full.body.courses.filter((c) => first.get(c.id)!.listings.length !== c.listings.length).map((c) => c.id);
    expect(grew.length).toBeGreaterThan(0);
    expect(batches.flat().length).toBe(done.count + grew.length);
    expect(batches.at(-1)!.map((c) => c.id).sort()).toEqual([...grew].sort());
  });

  it('reports which part of a fan-out stayed capped', async () => {
    h = await start();
    h.upstream.cappedCollege = true;
    const events = parseSse(await (await h.get('/api/courses/stream?mode=browse&year=2026&semester=20&category=big')).text());
    const done = events.at(-1)!.data as CourseStreamDone;
    expect(done.truncated).toBe(true);
    expect(done.truncatedIn).toEqual(['College Two']);
    const full = await h.json<CoursesResponse>('/api/courses?mode=browse&year=2026&semester=20&category=big');
    expect(full.body).toMatchObject({ truncated: true, truncatedIn: ['College Two'], fromCache: true });
  });

  it('replays a cached result as one batch', async () => {
    h = await start();
    await h.json('/api/courses?mode=english&year=2026&semester=20');
    const events = parseSse(await (await h.get('/api/courses/stream?mode=english&year=2026&semester=20')).text());
    expect(events.map((e) => e.event)).toEqual(['progress', 'batch', 'done']);
    expect(events[0]!.data).toEqual({ completed: 1, total: 1, label: 'Cached result' });
    expect(events[2]!.data.fromCache).toBe(true);
    expect(events[1]!.data.courses.length).toBe(events[2]!.data.count);
    expect(h.upstream.calls.search).toBe(1);
  });

  it('a stream that joins a running search gets everything found so far', async () => {
    h = await start();
    let release!: () => void;
    h.upstream.gate = new Promise((resolve) => (release = resolve));
    const first = h.get('/api/courses/stream?mode=english&year=2026&semester=20').then((r) => r.text());
    await vi.waitFor(() => expect(h.upstream.calls.search).toBe(1));
    const second = h.get('/api/courses/stream?mode=english&year=2026&semester=20').then((r) => r.text());
    await new Promise((resolve) => setTimeout(resolve, 30));
    release();
    const [a, b] = (await Promise.all([first, second])).map(parseSse);
    expect(h.upstream.calls.search).toBe(1);
    for (const events of [a!, b!]) {
      expect(events.at(-1)!.event).toBe('done');
      const count = events.filter((e) => e.event === 'batch').reduce((n, e) => n + e.data.courses.length, 0);
      expect(count).toBe(events.at(-1)!.data.count);
    }
  });

  it('ends with an error event when Yonsei fails', async () => {
    h = await start();
    h.upstream.failSearch = new YonseiError('Yonsei rejected the request: decodeUI');
    const response = await h.get('/api/courses/stream?mode=english&year=2026&semester=20');
    expect(response.status).toBe(200);
    const events = parseSse(await response.text());
    expect(events.at(-1)).toEqual({ event: 'error', data: { error: 'Yonsei rejected the request: decodeUI' } });
    expect(events.some((e) => e.event === 'done')).toBe(false);
  });

  it('keeps the search running for the cache when the client disconnects', async () => {
    h = await start();
    let release!: () => void;
    h.upstream.gate = new Promise((resolve) => (release = resolve));
    const controller = new AbortController();
    const pending = h.get('/api/courses/stream?mode=english&year=2026&semester=20', { signal: controller.signal });
    const response = await pending;
    await vi.waitFor(() => expect(h.upstream.calls.search).toBe(1));
    controller.abort();
    await response.text().catch(() => {});
    release();
    h.upstream.gate = null;
    await vi.waitFor(async () => {
      const again = await h.json<CoursesResponse>('/api/courses?mode=english&year=2026&semester=20');
      expect(again.body.fromCache).toBe(true);
    });
    expect(h.upstream.calls.search).toBe(1);
  });
});

describe('course detail endpoints', () => {
  it('GET /api/course/description', async () => {
    h = await start();
    const first = await h.json(`/api/course/description?year=2026&semester=20&sysinst=H1&code=CLC3101&name=THE%20BRITISH%20INVASION`);
    expect(Object.keys(first.body)).toEqual(['description']);
    expect(first.body.description).toMatch(/^Along with its rebellious philosophy/);
    expect(first.body.description).toBe(first.body.description.trim());
    // the name is not part of the cache key
    const second = await h.json(`/api/course/description?year=2026&semester=20&sysinst=H1&code=CLC3101`);
    expect(second.headers.get('x-cache')).toBe('HIT');
    expect(h.upstream.calls.description).toBe(1);
    expect((await h.json('/api/course/description?year=2026&semester=20&sysinst=H1')).status).toBe(400);
  });

  it('GET /api/course/notes', async () => {
    h = await start();
    const { body } = await h.json(`/api/course/notes?${REF}`);
    expect(body).toEqual({ notes: [{ marker: '③', text: 'UIC students Only' }] });
    expect((await h.json(`/api/course/notes?${REF}`)).headers.get('x-cache')).toBe('HIT');
    expect((await h.json('/api/course/notes?year=2026&semester=20&sysinst=H1&code=CLC3101')).status).toBe(400);
  });

  it('GET /api/course/equivalents', async () => {
    h = await start();
    const { body } = await h.json('/api/course/equivalents?sysinst=H1&code=CLC3101&equivalentCode=K00674');
    expect(body).toEqual({ courses: [{ code: 'CLC3101', name: 'THE BRITISH INVASION', credits: 3 }] });
    const none = await h.json('/api/course/equivalents?sysinst=H1&code=CLC3101');
    expect(none.status).toBe(200);
    expect(none.body).toEqual({ courses: [] });
    expect(h.upstream.calls.equivalents).toBe(1);
  });

  it('GET /api/course/mileage asks every offered term and keeps the order', async () => {
    h = await start();
    const { body } = await h.json<MileageResponse>(`/api/course/mileage?${REF}`);
    expect(body.terms.map((t) => `${t.year}${t.semester}`)).toEqual(['202620', '202610', '202520', '202510', '202420', '202410']);
    expect([...h.upstream.mileageTermsAsked].sort()).toEqual(['202410', '202420', '202510', '202520', '202610', '202620']);
    expect(body.terms[0]!.name).toBe('2026-2nd Semester');
    expect(body.terms[0]!.results).toHaveLength(1);
    const result = body.terms[0]!.results[0]!;
    expect(result).toMatchObject({ code: 'CLC3101', section: '01', lab: '00', fullCode: 'CLC3101-01-00', timeText: 'Tue8,9,Thu7', capacity: 25, minMileage: 1 });
    expect(result.gradeQuotas).toHaveLength(6);
    expect(Object.keys(result).sort()).toEqual(
      ['applicants', 'avgMileage', 'campus', 'capacity', 'code', 'credits', 'exchangeAllowed', 'fullCode', 'gradeQuotas', 'lab', 'majorQuota', 'maxBid', 'maxMileage', 'minMileage', 'name', 'professor', 'roomText', 'section', 'timeText'],
    );
    expect(body.terms[1]!.results).toEqual([]);
    await h.json(`/api/course/mileage?${REF}`);
    expect(h.upstream.calls.mileageTerms).toBe(1);
    expect(h.upstream.calls.mileageResult).toBe(6);
  });

  it('GET /api/course/mileage/ranks sorts by rank', async () => {
    h = await start();
    const { body } = await h.json<MileageRanksResponse>(`/api/course/mileage/ranks?${REF}`);
    expect(body.rows.map((row) => row.rank)).toEqual([0, 1, 2, 3, 4]);
    expect(body.rows[0]).toMatchObject({ mileage: 12, major: 'Y(Y)', appliedCourses: 5, grade: '4', enrolled: 'Y' });
    expect(Object.keys(body.rows[0]!).sort()).toEqual(
      ['appliedCourses', 'enrolled', 'firstTime', 'grade', 'graduating', 'lastTermCredits', 'lastTermCreditsRatio', 'major', 'mileage', 'rank', 'remark', 'totalCredits', 'totalCreditsRatio'],
    );
  });

  it('serves stale details when Yonsei is down and 502 otherwise', async () => {
    h = await start();
    await h.json(`/api/course/notes?${REF}`);
    h.clock.now += 2 * TTL.details;
    h.upstream.failAll = new YonseiError('Could not reach Yonsei (fetch failed)');
    const stale = await h.json(`/api/course/notes?${REF}`);
    expect(stale.status).toBe(200);
    expect(stale.headers.get('x-cache')).toBe('STALE');
    expect(stale.headers.get('x-fetched-at')).toBe('2026-12-01T03:00:00.000Z');
    const failed = await h.json(`/api/course/mileage?${REF}`);
    expect(failed.status).toBe(502);
    expect(failed.body).toEqual({ error: 'Could not reach Yonsei (fetch failed)' });
  });

  it('hides unexpected errors behind a generic 500', async () => {
    h = await start();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.upstream.failAll = new Error('secret internal detail');
    const failed = await h.json(`/api/course/notes?${REF}`);
    expect(failed.status).toBe(500);
    expect(failed.body).toEqual({ error: 'Internal server error' });
  });
});

describe('GET /api/syllabus/file', () => {
  it('names the uploaded file and caches the answer', async () => {
    h = await start({ syllabus: true });
    const first = await h.json(`/api/syllabus/file?id=${FILE_ID}`);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ fileName: 'Syllabus Fall 26.pdf' });
    expect(first.headers.get('x-cache')).toBe('MISS');
    const second = await h.json(`/api/syllabus/file?id=${FILE_ID}`);
    expect(second.headers.get('x-cache')).toBe('HIT');
    expect(h.upstream.calls.attachmentLink).toBe(1);
  });

  it('redirects /open to Yonsei\'s download link and asks for a new link once it is an hour old', async () => {
    h = await start({ syllabus: true });
    const open = () => h.get(`/api/syllabus/file/open?id=${FILE_ID}`, { redirect: 'manual' });
    const response = await open();
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(FILE_LINK);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    await open();
    expect(h.upstream.calls.attachmentLink).toBe(1);
    h.clock.now += TTL.fileLink + 1;
    await open();
    expect(h.upstream.calls.attachmentLink).toBe(2);
  });

  it('never redirects anywhere but to Yonsei', async () => {
    h = await start({ syllabus: true });
    for (const url of ['https://elsewhere.example/file', 'http://underwood1.yonsei.ac.kr/file', 'javascript:alert(1)', 'not a url']) {
      h.upstream.attachment = { fileName: 'x.pdf', url };
      const response = await h.get(`/api/syllabus/file/open?id=${FILE_ID}`, { redirect: 'manual' });
      expect(response.status).toBe(502);
      expect(response.headers.get('location')).toBeNull();
    }
    // A failed lookup is not remembered.
    h.upstream.attachment = { fileName: 'x.pdf', url: FILE_LINK };
    expect((await h.get(`/api/syllabus/file/open?id=${FILE_ID}`, { redirect: 'manual' })).status).toBe(302);
  });

  it('rejects anything that is not a file id', async () => {
    h = await start({ syllabus: true });
    expect((await h.get('/api/syllabus/file')).status).toBe(400);
    expect((await h.get('/api/syllabus/file?id=..%2F..%2Fetc%2Fpasswd')).status).toBe(400);
    expect((await h.get('/api/syllabus/file/open?id=%3Cscript%3E')).status).toBe(400);
    expect(h.upstream.calls.attachmentLink).toBeUndefined();
  });
});

describe('GET /api/syllabus', () => {
  it('is 501 when the feature is off', async () => {
    h = await start();
    const response = await h.json(`/api/syllabus?${REF}`);
    expect(response.status).toBe(501);
    expect(typeof response.body.error).toBe('string');
  });

  it('returns a page that posts the encrypted report parameters to Yonsei', async () => {
    h = await start({ syllabus: true });
    const response = await h.get(`/api/syllabus?${REF}&category=s1`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('content-security-policy')).toContain('form-action https://underwood1.yonsei.ac.kr');
    const html = await response.text();
    expect(html).toContain('<form id="report" method="post" action="https://underwood1.yonsei.ac.kr/report/createJSPReport.jsp"');
    expect(html).toContain("document.getElementById('report').submit()");
    expect(html).toContain('name="filePath" value="sch/sles/slessy/slessy0020_prn06.crf"');
    expect(html).toContain('name="dbName" value="YI3"');
    const encoded = /name="reportParams" value="ENC\(([^"]*)\)"/.exec(html)![1]!;
    const params = JSON.parse(encoded.replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
    expect(params).toMatchObject({
      sysinstDivCd: 'H1',
      syy: '2026',
      smtDivCd: '20',
      subjtnb: 'CLC3101',
      corseDvclsNo: '01',
      prctsCorseDvclsNo: '00',
      smtDivNm: '2nd Semester',
      campsBusnsCd: 's1',
      lang: 'en',
      g_reportLog: '2026-12-01 12:00:00',
    });
    expect(h.upstream.calls.search).toBeUndefined(); // the category hint avoids a lookup
  });

  it('looks the category up by course code when no hint is given', async () => {
    h = await start({ syllabus: true });
    const row = ENGLISH.find((r) => r.campsBusnsCd === 's3') ?? ENGLISH[0]!;
    const query = `year=${row.syy}&semester=${row.smtDivCd}&sysinst=${row.sysinstDivCd}&code=${row.subjtnb}&section=${row.corseDvclsNo}&lab=${row.prctsCorseDvclsNo}`;
    const html = await (await h.get(`/api/syllabus?${query}`)).text();
    expect(h.upstream.searches).toEqual([{ syy: row.syy, smtDivCd: row.smtDivCd, searchGbn: '2', kwdDivCd: '1', kwd: row.subjtnb }]);
    const template = reportTemplate(String(row.syy), String(row.smtDivCd), String(row.campsBusnsCd), String(row.sysinstDivCd));
    expect(html).toContain(`slessy0020_prn${template}.crf`);
    expect(html).toContain(`&quot;campsBusnsCd&quot;:&quot;${row.campsBusnsCd}&quot;`);
  });

  it('passes a link to the uploaded file on to the report, like Yonsei\'s page', async () => {
    h = await start({ syllabus: true });
    const reportParams = async (query: string) => {
      const html = await (await h.get(`/api/syllabus?${query}`)).text();
      const encoded = /name="reportParams" value="ENC\(([^"]*)\)"/.exec(html)![1]!;
      return JSON.parse(encoded.replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
    };
    expect((await reportParams(`${REF}&category=s1`)).attflUuid).toBe('');
    expect(h.upstream.calls.attachmentLink).toBeUndefined();
    expect((await reportParams(`${REF}&category=s1&file=${FILE_ID}`)).attflUuid).toBe(FILE_LINK);
    expect(h.upstream.attachmentsAsked).toEqual([FILE_ID]);
    expect((await h.get(`/api/syllabus?${REF}&category=s1&file=..%2Fetc`)).status).toBe(400);
  });

  it('still opens the syllabus when the link to the file cannot be had', async () => {
    h = await start({ syllabus: true });
    h.upstream.attachment = { fileName: null, url: 'https://elsewhere.example/file' };
    const response = await h.get(`/api/syllabus?${REF}&category=s1&file=${FILE_ID}`);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('&quot;attflUuid&quot;:&quot;&quot;');
    expect(html).not.toContain('elsewhere.example');
  });

  it('validates the course reference and escapes what it prints', async () => {
    h = await start({ syllabus: true });
    expect((await h.get('/api/syllabus?year=2026&semester=20')).status).toBe(400);
    expect((await h.get(`/api/syllabus?${REF}&category=%3Cscript%3E`)).status).toBe(400);
    expect((await h.get(`/api/syllabus?${REF.replace('CLC3101', '%3Cb%3E')}`)).status).toBe(400);
  });

  it('picks the report template like Yonsei\'s page', () => {
    expect(reportTemplate('2022', '20', 's1', 'H1')).toBe('11');
    expect(reportTemplate('2022', '21', 's3', 'H1')).toBe('11');
    expect(reportTemplate('2023', '10', 's1', 'H1')).toBe('06');
    expect(reportTemplate('2026', '20', 's2', 'W1')).toBe('07');
    expect(reportTemplate('2026', '20', 's3', 'A')).toBe('08');
    expect(reportTemplate('2026', '20', 's4', 'W')).toBe('08');
    expect(reportTemplate('2026', '20', 's7', 'H8')).toBe('09');
    expect(reportTemplate('2026', '20', 's7', 'W9')).toBe('10');
    expect(reportTemplate('2026', '20', '', 'H1')).toBe('06');
  });
});

describe('routing', () => {
  it('unknown API paths are JSON 404s, other methods 405', async () => {
    h = await start();
    const missing = await h.json('/api/nope');
    expect(missing.status).toBe(404);
    expect(missing.body.error).toMatch(/Unknown API endpoint/);
    expect((await h.json('/api')).status).toBe(404);
    const post = await h.get('/api/meta', { method: 'POST' });
    expect(post.status).toBe(405);
    expect(await post.json()).toEqual({ error: 'Only GET is supported' });
    expect((await h.json('/api/meta/')).status).toBe(200);
  });

  it('allows cross-origin reads only from local origins', async () => {
    h = await start();
    const dev = await h.get('/api/meta', { headers: { Origin: 'http://localhost:5173' } });
    expect(dev.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect((await h.get('/api/meta')).status).toBe(200); // no Origin: same-origin page, curl, …
  });

  it('refuses API requests from other websites and for foreign host names', async () => {
    h = await start();
    const other = await h.get('/api/meta', { headers: { Origin: 'https://evil.example' } });
    expect(other.status).toBe(403);
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
    // a no-cors request (<img>, <script>, form) carries no Origin, but browsers label it
    const embedded = await h.get('/api/courses?mode=english&year=2026&semester=20', { headers: { 'Sec-Fetch-Site': 'cross-site' } });
    expect(embedded.status).toBe(403);
    expect((await h.get('/api/meta', { headers: { 'Sec-Fetch-Site': 'same-origin' } })).status).toBe(200);
    expect(h.upstream.calls.search ?? 0).toBe(0);
    // DNS rebinding: the browser thinks it talks to another site
    expect((await rawGet(h.port, '/api/meta', 'evil.example:8787')).status).toBe(403);
    expect((await rawGet(h.port, '/api/meta', `localhost:${h.port}`)).status).toBe(200);
  });

  it('answers a malformed request URL with 400 instead of crashing', async () => {
    h = await start();
    expect((await rawGet(h.port, '//[')).status).toBe(400);
    expect((await h.get('/api/meta')).status).toBe(200);
  });

  it('explains itself when the frontend has not been built', async () => {
    h = await start();
    const response = await h.get('/');
    expect(response.status).toBe(404);
    expect(await response.text()).toContain('Frontend not built yet');
    expect((await h.json('/api/meta')).status).toBe(200);
  });

  it('serves the built frontend with an SPA fallback', async () => {
    const dist = tempDir('ycs-dist-');
    fs.mkdirSync(path.join(dist, 'assets'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>app</title>');
    fs.writeFileSync(path.join(dist, 'assets', 'app-abc123.js'), 'console.log(1)');
    fs.writeFileSync(path.join(dist, '..', 'ycs-secret.txt'), 'secret');
    try {
      h = await start({ webDist: dist });
      const index = await h.get('/');
      expect(index.status).toBe(200);
      expect(index.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(index.headers.get('cache-control')).toBe('no-cache');
      expect(await index.text()).toContain('<title>app</title>');

      const asset = await h.get('/assets/app-abc123.js');
      expect(asset.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
      expect(asset.headers.get('cache-control')).toContain('immutable');
      expect(await asset.text()).toBe('console.log(1)');

      const route = await h.get('/timetable/2026');
      expect(route.status).toBe(200);
      expect(await route.text()).toContain('<title>app</title>');

      expect((await h.get('/assets/missing.js')).status).toBe(404);
      // path traversal never leaves the folder
      const escaped = await h.get('/..%2Fycs-secret.txt');
      expect(await escaped.text()).not.toContain('secret');
      const raw = await h.get('/%2e%2e/ycs-secret.txt');
      expect(await raw.text()).not.toContain('secret');
      // API routes are never swallowed by the fallback
      expect((await h.json('/api/nope')).status).toBe(404);
    } finally {
      fs.rmSync(dist, { recursive: true, force: true });
      fs.rmSync(path.join(dist, '..', 'ycs-secret.txt'), { force: true });
    }
  });
});
