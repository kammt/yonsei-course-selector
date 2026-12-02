import { describe, expect, it } from 'vitest';
import {
  CourseCollector,
  normalizeCourses,
  toCodeItems,
  toCourse,
  toEquivalents,
  toMileageRank,
  toMileageResult,
  toNotes,
} from '../src/normalize.ts';
import type { RawRow } from '../src/yonsei/api.ts';
import { sample } from './helpers.ts';

const english = sample<{ dsSles251: RawRow[] }>('s_eng_all.json').dsSles251;

describe('toCourse', () => {
  it('maps the first recorded row', () => {
    const course = toCourse(english[0] as RawRow);
    expect(course).toEqual({
      id: '2026-20-CLC4714-01-00',
      year: '2026',
      semester: '20',
      termName: '2026-2nd Semester',
      sysinst: 'H1',
      category: 's1',
      code: 'CLC4714',
      section: '01',
      lab: '00',
      fullCode: 'CLC4714-01-00',
      name: 'TOPICS IN THE COMPARATIVE PHILOSOPHY OF LITERATURE',
      subtitle: null,
      department: 'Underwood International College UD-Comparative Literature and Culture',
      departmentCode: '1012',
      courseType: 'ME',
      grade: '4',
      listings: [
        { departmentCode: '1012', department: 'Underwood International College UD-Comparative Literature and Culture', courseType: 'ME', grade: '4' },
      ],
      campus: 'Sinchon Campus',
      credits: 3,
      hours: 3,
      professor: 'ADLER ANTHONY',
      timeText: 'Mon4,Wed3,4',
      roomText: 'DWHAB103',
      meetings: [
        { day: 0, periods: [4], start: 720, end: 770, room: 'DWHAB103', parenthesized: false },
        { day: 2, periods: [3, 4], start: 660, end: 770, room: 'DWHAB103', parenthesized: false },
      ],
      notes: 'UIC students Only',
      language: 'English',
      exchangeEligible: false,
      evaluation: 'Absolute evaluation',
      delivery: 'Offline',
      session: 'Semester',
      cancelled: false,
      equivalentCode: 'K00276',
      changed: { time: false, room: false, professor: false },
      syllabusFileId: null,
    });
  });

  it('carries the id of a file uploaded with the syllabus', () => {
    const withFile = english.find((row) => row.subjtnbCorsePrcts === 'CTM1001-01-00') as RawRow;
    expect(toCourse(withFile)?.syllabusFileId).toBe('9cb8fbe11be6469b9121f65a440f0946');
    expect(toCourse({ ...withFile, attflUuid: '  ' })?.syllabusFileId).toBeNull();
  });

  it('trims strings, turns blanks into null and reads the flags', () => {
    const course = toCourse({
      syy: '2026',
      smtDivCd: '20',
      subjtnb: ' ABC1234 ',
      corseDvclsNo: '02',
      prctsCorseDvclsNo: '01',
      subjtNm: '  Padded name ',
      subjtSbtlNm: '   ',
      cgprfNm: '',
      lctreTimeNm: null,
      lecrmNm: '  ',
      atntnMattrDesc: ' ',
      srclnLctreLangDivNm: null,
      cdt: '1.5',
      rcognHrs: null,
      excstPercpFg: '1',
      rmvlcYn: '1',
      rmvlcYnNm: ' ',
      subjtChngGudncDivCdTm: '1',
      subjtChngGudncDivCdPl: null,
      subjtChngGudncDivCdPr: '1',
      estblDeprtCd: '9999',
      estblDeprtNm: ' Dept ',
      hy: '0',
    });
    expect(course).toMatchObject({
      id: '2026-20-ABC1234-02-01',
      code: 'ABC1234',
      fullCode: 'ABC1234-02-01',
      name: 'Padded name',
      subtitle: null,
      professor: null,
      timeText: '',
      roomText: '',
      meetings: [],
      notes: null,
      language: null,
      credits: 1.5,
      hours: null,
      exchangeEligible: true,
      cancelled: true,
      changed: { time: true, room: false, professor: true },
      department: 'Dept',
      grade: '0',
      courseType: null,
      campus: null,
      equivalentCode: null,
      termName: '2026-20',
      sysinst: '',
      category: '',
    });
  });

  it('skips rows without a course code or term', () => {
    expect(toCourse({ syy: '2026', smtDivCd: '20' })).toBeNull();
    expect(toCourse({ subjtnb: 'ABC1234' })).toBeNull();
  });
});

describe('normalizeCourses on the recorded English-lecture sample', () => {
  const courses = normalizeCourses(english);

  it('merges per-department duplicates into one course with all listings', () => {
    const rowIds = english.map((row) => `${row.syy}-${row.smtDivCd}-${row.subjtnb}-${row.corseDvclsNo}-${row.prctsCorseDvclsNo}`);
    const uniqueIds = new Set(rowIds);
    expect(uniqueIds.size).toBeLessThan(english.length); // the sample really contains duplicates
    expect(courses).toHaveLength(uniqueIds.size);
    expect(new Set(courses.map((course) => course.id)).size).toBe(courses.length);

    const listingKeys = new Set(english.map((row) => [row.subjtnbCorsePrcts, row.estblDeprtCd, row.subsrtDivNm, row.hy].join('|')));
    expect(courses.reduce((sum, course) => sum + course.listings.length, 0)).toBe(listingKeys.size);
  });

  it('keeps the first listing as the primary one', () => {
    const multi = courses.filter((course) => course.listings.length > 1);
    expect(multi.length).toBeGreaterThan(0);
    for (const course of courses) {
      expect(course.listings.length).toBeGreaterThanOrEqual(1);
      expect(course.listings[0]).toEqual({
        departmentCode: course.departmentCode,
        department: course.department,
        courseType: course.courseType,
        grade: course.grade,
      });
      const firstRow = english.find((row) => row.subjtnbCorsePrcts === course.fullCode) as RawRow;
      expect(course.departmentCode).toBe(firstRow.estblDeprtCd);
    }
    const example = multi[0]!;
    expect(new Set(example.listings.map((l) => `${l.departmentCode}|${l.courseType}|${l.grade}`)).size).toBe(example.listings.length);
  });

  it('yields sane fields for every course', () => {
    for (const course of courses) {
      expect(course.id).toBe(`${course.year}-${course.semester}-${course.code}-${course.section}-${course.lab}`);
      expect(course.fullCode).toBe(`${course.code}-${course.section}-${course.lab}`);
      expect(course.year).toBe('2026');
      expect(course.semester).toBe('20');
      expect(course.name.length).toBeGreaterThan(0);
      expect(course.sysinst).not.toBe('');
      expect(course.category).toMatch(/^s\d$/);
      expect(Number.isFinite(course.credits)).toBe(true);
      expect(typeof course.exchangeEligible).toBe('boolean');
      for (const value of [course.subtitle, course.professor, course.notes, course.language, course.campus, course.delivery]) {
        if (value !== null) expect(value).toBe(value.trim());
        expect(value).not.toBe('');
      }
      if (/Mon|Tue|Wed|Thu|Fri|Sat|Sun/.test(course.timeText)) expect(course.meetings.length).toBeGreaterThan(0);
    }
    expect(courses.some((course) => course.exchangeEligible)).toBe(true);
    expect(courses.every((course) => course.language === 'English')).toBe(true);
  });
});

describe('CourseCollector', () => {
  const row = (dept: string, extra: RawRow = {}): RawRow => ({
    syy: '2026',
    smtDivCd: '20',
    subjtnb: 'AAA1000',
    corseDvclsNo: '01',
    prctsCorseDvclsNo: '00',
    subjtNm: 'Course',
    estblDeprtCd: dept,
    estblDeprtNm: `Dept ${dept}`,
    subsrtDivNm: 'ME',
    hy: '3',
    cdt: 3,
    ...extra,
  });

  it('returns only first-seen courses and merges later listings', () => {
    const collector = new CourseCollector();
    expect(collector.add([row('1'), row('2')]).map((c) => c.id)).toEqual(['2026-20-AAA1000-01-00']);
    expect(collector.add([row('2'), row('3')])).toEqual([]); // nothing new, one more listing
    expect(collector.add([row('1', { corseDvclsNo: '02' })]).map((c) => c.fullCode)).toEqual(['AAA1000-02-00']);
    const [first, second] = collector.courses();
    expect(collector.size).toBe(2);
    expect(first?.listings.map((l) => l.departmentCode)).toEqual(['1', '2', '3']);
    expect(first?.departmentCode).toBe('1');
    expect(second?.listings).toHaveLength(1);
  });

  it('treats a different course type or grade in the same department as another listing', () => {
    const collector = new CourseCollector();
    collector.add([row('1'), row('1'), row('1', { subsrtDivNm: 'MR' }), row('1', { hy: '4' })]);
    expect(collector.courses()[0]?.listings).toHaveLength(3);
  });
});

describe('detail mappers', () => {
  it('maps code lists', () => {
    expect(toCodeItems(sample('code_SLES0890.json').dsCdt, 'code', 'fullNm')).toEqual([
      { code: '%', name: 'full credit' },
      { code: '1', name: '1 credit' },
      { code: '2', name: '2 credit' },
      { code: '3', name: '3 credit' },
      { code: '*', name: 'other credits' },
    ]);
    const colleges = toCodeItems(sample('univ_s3_2026_20.json').dsUnivCd, 'deptCd', 'deptNm');
    expect(colleges[0]).toEqual({ code: 's3201', name: 'Graduate School' });
    const departments = toCodeItems(sample('facly_s1125.json').dsFaclyCd, 'deptCd', 'deptNm');
    expect(departments[1]).toEqual({ code: '1012', name: 'UD-Comparative Literature and Culture' });
    expect(toCodeItems([{ code: 'a', n: 'A' }, { code: 'a', n: 'dup' }, { code: ' ', n: 'blank' }, { code: 'b' }], 'code', 'n')).toEqual([
      { code: 'a', name: 'A' },
      { code: 'b', name: 'b' },
    ]);
  });

  it('maps notes', () => {
    expect(toNotes(sample('d_notes.json').dsSles261)).toEqual([{ marker: '③', text: 'UIC students Only' }]);
    expect(toNotes([{ atntnMattrCd: ' ', atntnMattrDesc: null }])).toEqual([]);
  });

  it('maps equivalent courses', () => {
    expect(toEquivalents(sample('d_same.json').dsSles086)).toEqual([{ code: 'CLC3101', name: 'THE BRITISH INVASION', credits: 3 }]);
    // BIZ1101 on 2026-12-01: the same course once per curriculum year
    const rows = [
      { subjtnb: 'BIZ1101', subjtNm: 'ACCOUNTING PRINCIPLES', cdt: 3 },
      { subjtnb: 'BIZ1101', subjtNm: 'PRINCIPLES OF ACCOUNTING', cdt: 3 },
      { subjtnb: 'BIZ1101', subjtNm: 'ACCOUNTING PRINCIPLES', cdt: 3 },
      { subjtnb: 'BIZ1101', subjtNm: 'PRINCIPLES OF ACCOUNTING', cdt: 3 },
    ];
    expect(toEquivalents(rows).map((course) => course.name)).toEqual(['ACCOUNTING PRINCIPLES', 'PRINCIPLES OF ACCOUNTING']);
  });

  it('maps a mileage result', () => {
    expect(toMileageResult(sample('d_mlg.json').dsSles251[0])).toEqual({
      code: 'CLC3101',
      section: '01',
      lab: '00',
      fullCode: 'CLC3101-01-00',
      name: 'THE BRITISH INVASION',
      professor: 'LEE JI HOON',
      timeText: 'Tue8,9,Thu7',
      roomText: 'DWHAB102',
      campus: 'Sinchon Campus',
      credits: 3,
      capacity: 25,
      applicants: 17,
      majorQuota: '25(Y)',
      gradeQuotas: [0, 0, 0, 0, 0, 0],
      exchangeAllowed: false,
      maxBid: 36,
      minMileage: 1,
      maxMileage: 23,
      avgMileage: 9.35,
    });
    expect(toMileageResult({ subjtnb: 'X', excstPosblYn: 'Y' })).toMatchObject({
      fullCode: 'X--',
      exchangeAllowed: true,
      capacity: null,
      gradeQuotas: [null, null, null, null, null, null],
    });
    expect(toMileageResult({}).exchangeAllowed).toBeNull();
  });

  it('maps mileage ranking rows', () => {
    const rows = sample('d_mlgrank.json').dsSles440.map(toMileageRank);
    expect(rows[0]).toEqual({
      rank: 0,
      mileage: 12,
      major: 'Y(Y)',
      appliedCourses: 5,
      graduating: 'N',
      firstTime: 'Y',
      totalCreditsRatio: 0.9126,
      lastTermCreditsRatio: 1,
      totalCredits: '115/126',
      lastTermCredits: '18/18',
      grade: '4',
      enrolled: 'Y',
      remark: '*',
    });
    expect(rows[1].remark).toBeNull();
    expect(toMileageRank({ mlgVal: 3 })).toBeNull();
  });
});
