/**
 * Integration tests against the real Yonsei servers. They only run with
 * LIVE=1 (`npm run test:live`); `npm test` stays offline.
 *
 * One client and one temporary cache are shared by the whole file so that the
 * session, the code lists and the searches are fetched only once.
 */
import fs from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import type { Course } from '../../shared/types.ts';
import { DiskCache } from '../src/cache.ts';
import { Service } from '../src/service.ts';
import { SyllabusBuilder } from '../src/syllabus.ts';
import { parseCourseQuery } from '../src/validate.ts';
import { YonseiApi } from '../src/yonsei/api.ts';
import { aesDecrypt } from '../src/yonsei/crypto.ts';
import { tempDir } from './helpers.ts';

const LIVE = process.env.LIVE === '1';
const TIMEOUT = 180_000;

const YEAR = '2026';
const SEMESTER = '20';
const CLC = { year: YEAR, semester: SEMESTER, sysinst: 'H1', code: 'CLC3101', section: '01', lab: '00' };

describe.skipIf(!LIVE)('live Yonsei API', () => {
  const dir = LIVE ? tempDir('ycs-live-') : '';
  const api = new YonseiApi();
  const service = new Service(api, new DiskCache(dir), { syllabus: true });
  let english: Course[] = [];

  afterAll(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    console.log(`[live] upstream HTTP requests in total: ${api.client.requestCount}`);
  });

  it('meta', async () => {
    const { value, fromCache } = await service.meta();
    expect(fromCache).toBe(false);
    expect(value.defaultTerm.year).toMatch(/^\d{4}$/);
    expect(['10', '11', '20', '21']).toContain(value.defaultTerm.semester);
    expect(value.semesters.map((s) => s.code).sort()).toEqual(['10', '11', '20', '21']);
    expect(value.grades[0]!.code).toBe('%');
    expect(value.grades.length).toBeGreaterThan(4);
    expect(value.credits[0]!.code).toBe('%');
    expect(value.credits.map((c) => c.code)).toEqual(expect.arrayContaining(['1', '2', '3', '*']));
    expect(value.campuses.length).toBeGreaterThan(1);
    for (const item of [...value.semesters, ...value.grades, ...value.credits, ...value.campuses]) {
      expect(item.name).toMatch(/[A-Za-z0-9]/); // English labels
    }
    expect(value.features.syllabus).toBe(true);
    console.log(`[live] default term ${value.defaultTerm.year}/${value.defaultTerm.semester}`);
  }, TIMEOUT);

  it('categories → colleges → departments', async () => {
    const { categories } = (await service.categories(YEAR, SEMESTER)).value;
    expect(categories.map((c) => c.code)).toEqual(expect.arrayContaining(['s1', 's3']));
    const { colleges } = (await service.colleges(YEAR, SEMESTER, 's3')).value;
    expect(colleges.length).toBeGreaterThan(5);
    expect(colleges[0]).toEqual({ code: expect.stringMatching(/^\w+$/), name: expect.any(String) });
    const { departments } = (await service.departments(YEAR, SEMESTER, 's3', colleges[0]!.code)).value;
    expect(departments.length).toBeGreaterThan(5);
    const again = await service.colleges(YEAR, SEMESTER, 's3');
    expect(again.fromCache).toBe(true);
    console.log(`[live] ${categories.length} categories, ${colleges.length} colleges in s3, ${departments.length} departments in ${colleges[0]!.name}`);
  }, TIMEOUT);

  it('english mode returns the whole term in one request', async () => {
    const query = parseCourseQuery({ mode: 'english', year: YEAR, semester: SEMESTER });
    const response = await service.courses(query);
    english = response.courses;
    expect(response.fromCache).toBe(false);
    expect(response.upstreamRequests).toBe(1);
    expect(response.truncated).toBe(false);
    expect(english.length).toBeGreaterThan(1000);

    const ids = new Set(english.map((c) => c.id));
    expect(ids.size).toBe(english.length);
    for (const course of english) {
      expect(course.id).toBe(`${YEAR}-${SEMESTER}-${course.code}-${course.section}-${course.lab}`);
      expect(course.fullCode).toBe(`${course.code}-${course.section}-${course.lab}`);
      expect(course.name).not.toBe('');
      expect(course.sysinst).not.toBe('');
      expect(course.listings.length).toBeGreaterThan(0);
      expect(course.listings[0]!.departmentCode).toBe(course.departmentCode);
      expect(Number.isFinite(course.credits)).toBe(true);
      for (const meeting of course.meetings) {
        expect(meeting.day).toBeGreaterThanOrEqual(0);
        expect(meeting.day).toBeLessThanOrEqual(6);
        expect(meeting.end - meeting.start).toBe(meeting.periods.length * 60 - 10);
      }
    }
    // every course that prints a time is understood by the parser
    const unparsed = english.filter((c) => c.timeText.trim() !== '' && c.meetings.length === 0);
    const categories = new Map<string, number>();
    for (const c of english) categories.set(c.category, (categories.get(c.category) ?? 0) + 1);
    console.log(
      `[live] english ${YEAR}/${SEMESTER}: ${english.length} courses, ` +
        `${english.reduce((n, c) => n + c.listings.length, 0)} listings, ` +
        `${english.filter((c) => c.exchangeEligible).length} exchange-eligible, ` +
        `categories ${JSON.stringify(Object.fromEntries(categories))}, ` +
        `unparsed times: ${JSON.stringify([...new Set(unparsed.map((c) => c.timeText))].slice(0, 20))}`,
    );
    expect(english.some((c) => c.exchangeEligible)).toBe(true);
    expect(english.some((c) => c.category === 's3')).toBe(true);
    expect(unparsed.length).toBeLessThan(english.length * 0.02);

    const cached = await service.courses(query);
    expect(cached.fromCache).toBe(true);
    expect(cached.fetchedAt).toBe(response.fetchedAt);
    expect(cached.courses.length).toBe(english.length);
  }, TIMEOUT);

  it('browse mode works around the 200-row cap (s1 / s1125)', async () => {
    const labels = new Set<string>();
    // Batches are merged by id; a later version (more department listings) replaces an earlier one.
    const batched = new Map<string, unknown>();
    const response = await service.courses(
      parseCourseQuery({ mode: 'browse', year: YEAR, semester: SEMESTER, category: 's1', college: 's1125' }),
      false,
      {
        onProgress: (p) => labels.add(p.label),
        onBatch: (courses) => {
          for (const course of courses) batched.set(course.id, course);
        },
      },
    );
    expect(response.courses.length).toBeGreaterThan(200);
    expect(response.upstreamRequests).toBeGreaterThan(1);
    expect(response.truncated).toBe(false);
    expect(batched.size).toBe(response.courses.length);
    for (const course of response.courses) expect(batched.get(course.id)).toEqual(course);
    expect(new Set(response.courses.map((c) => c.id)).size).toBe(response.courses.length);
    for (const course of response.courses) expect(course.category).toBe('s1');
    console.log(
      `[live] browse s1/s1125: ${response.courses.length} courses in ${response.upstreamRequests} upstream requests, ` +
        `truncated=${response.truncated}, ${labels.size} progress labels`,
    );
  }, TIMEOUT);

  it('a small browse query needs one request, and an empty term is not an error', async () => {
    const small = await service.courses(
      parseCourseQuery({ mode: 'browse', year: YEAR, semester: SEMESTER, category: 's1', college: 's1125', department: '1012' }),
    );
    expect(small.upstreamRequests).toBe(1);
    expect(small.courses.length).toBeGreaterThan(0);
    expect(small.courses.length).toBeLessThan(200);
    const empty = await service.courses(parseCourseQuery({ mode: 'online', year: '2019', semester: '11' }));
    expect(Array.isArray(empty.courses)).toBe(true);
    console.log(`[live] s1/s1125/1012: ${small.courses.length} courses; online 2019/11: ${empty.courses.length} courses`);
  }, TIMEOUT);

  it('keyword search by course code', async () => {
    const response = await service.courses(parseCourseQuery({ mode: 'keyword', year: YEAR, semester: SEMESTER, keywordType: '1', keyword: 'CLC3101' }));
    const course = response.courses.find((c) => c.fullCode === 'CLC3101-01-00');
    expect(course).toBeDefined();
    expect(course).toMatchObject({ sysinst: 'H1', category: 's1', timeText: 'Tue8,9,Thu7' });
    expect(course!.meetings.map((m) => [m.day, m.periods])).toEqual([
      [1, [8, 9]],
      [3, [7]],
    ]);
  }, TIMEOUT);

  it('description', async () => {
    const { value } = await service.description({ year: YEAR, semester: SEMESTER, sysinst: 'H1', code: 'CLC3101', name: 'THE BRITISH INVASION' });
    expect(value.description.length).toBeGreaterThan(50);
  }, TIMEOUT);

  it('notes', async () => {
    const { value } = await service.notes(CLC);
    expect(value.notes.length).toBeGreaterThan(0);
    expect(value.notes[0]!.text).not.toBe('');
  }, TIMEOUT);

  it('equivalents', async () => {
    const { value } = await service.equivalents({ sysinst: 'H1', code: 'CLC3101', equivalentCode: 'K00674' });
    expect(value.courses.some((c) => c.code === 'CLC3101')).toBe(true);
  }, TIMEOUT);

  it('mileage history and ranks for CLC3101-01-00', async () => {
    const { value } = await service.mileage(CLC);
    expect(value.terms.length).toBeGreaterThan(0);
    const current = value.terms.find((t) => t.year === YEAR && t.semester === SEMESTER);
    expect(current).toBeDefined();
    // Yonsei answers with the requested section only
    expect(current!.results.map((r) => r.fullCode)).toEqual(['CLC3101-01-00']);
    expect(current!.results[0]!.capacity).toBeGreaterThan(0);
    for (const term of value.terms) {
      for (const result of term.results) expect(result.fullCode).toBe('CLC3101-01-00');
    }
    const ranks = (await service.mileageRanks(CLC)).value.rows;
    expect(ranks.length).toBeGreaterThan(0);
    expect(ranks.map((r) => r.rank)).toEqual([...ranks.map((r) => r.rank)].sort((a, b) => a - b));
    console.log(
      `[live] mileage CLC3101-01-00: ${value.terms.map((t) => `${t.year}/${t.semester}:${t.results.length}`).join(' ')}; ${ranks.length} rank rows`,
    );
  }, TIMEOUT);

  it('uploaded syllabus files: Yonsei names the file and issues a download link', async () => {
    const response = await service.courses(parseCourseQuery({ mode: 'english', year: YEAR, semester: SEMESTER }));
    const withFile = response.courses.filter((course) => course.syllabusFileId);
    expect(withFile.length).toBeGreaterThan(0);
    const course = withFile[0]!;
    const link = await service.syllabusFileLink(course.syllabusFileId!);
    expect(link.url).toMatch(/^https:\/\/underwood1\.yonsei\.ac\.kr\/com\/cmsv\/FileCtr\/fileExtentalDownload\.do\?info=/);
    expect(link.fileName).toMatch(/\.\w{2,5}$/);
    expect((await service.syllabusFile(course.syllabusFileId!)).value.fileName).toBe(link.fileName);
    const form = await new SyllabusBuilder(service).form(course, course.category, course.syllabusFileId!);
    expect(JSON.parse(aesDecrypt(form.fields.reportParams!).split('^[this]^')[1]!).attflUuid).toBe(link.url);
    console.log(`[live] ${withFile.length} of ${response.courses.length} English courses have an uploaded file; ${course.fullCode}: ${link.fileName}`);
  }, TIMEOUT);

  it('syllabus form carries parameters Yonsei can decrypt', async () => {
    const form = await new SyllabusBuilder(service).form(CLC);
    expect(form.action).toBe('https://underwood1.yonsei.ac.kr/report/createJSPReport.jsp');
    expect(form.fields.filePath).toBe('sch/sles/slessy/slessy0020_prn06.crf');
    const [start, json, end] = aesDecrypt(form.fields.reportParams!).split('^[this]^');
    expect(Number(end) - Number(start)).toBe(300_000);
    expect(Math.abs(Number(start) - Date.now())).toBeLessThan(10 * 60_000);
    expect(JSON.parse(json!)).toMatchObject({ subjtnb: 'CLC3101', campsBusnsCd: 's1', smtDivNm: '2nd Semester' });
  }, TIMEOUT);
});
