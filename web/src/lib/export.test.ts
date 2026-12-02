import { describe, expect, it } from 'vitest';
import { buildExportRows, EXPORT_COLUMNS, exportFileName, toCsv, toSheetValues } from './export';
import { addToCalendar, emptyPlan, saveCourse } from './plan';
import { makeCourse, meeting } from './testing';

function samplePlan() {
  const late = makeCourse({ code: 'AAA1000', name: 'Late Seminar', meetings: [meeting(3, [7, 8, 9], 'NMH702')], roomText: 'NMH702', timeText: 'Thu7,8,9' });
  const early = makeCourse({ code: 'BBB2000', name: 'Early Lecture', meetings: [meeting(1, [1, 2, 3])], timeText: 'Tue1,2,3', credits: 2 });
  const clash = makeCourse({ code: 'CCC3000', name: 'Clashing, "Quoted" Course', meetings: [meeting(1, [3, 4])], timeText: 'Tue3,4', professor: null });
  const savedOnly = makeCourse({ code: 'DDD4000', name: 'Bookmark Only', exchangeEligible: false, cancelled: true, notes: 'line one\nline two' });
  let plan = emptyPlan();
  plan = saveCourse(plan, savedOnly);
  plan = addToCalendar(plan, late);
  plan = addToCalendar(plan, early);
  plan = addToCalendar(plan, clash);
  return { plan, late, early, clash, savedOnly };
}

describe('buildExportRows', () => {
  it('has one row per saved course: calendar first in weekly order, then the rest', () => {
    const { plan } = samplePlan();
    const rows = buildExportRows(plan);
    expect(rows.map((r) => r.name)).toEqual(['Early Lecture', 'Clashing, "Quoted" Course', 'Late Seminar', 'Bookmark Only']);
    expect(rows.map((r) => r.inCalendar)).toEqual(['Yes', 'Yes', 'Yes', 'No']);
  });

  it('lists a calendar course without a fixed time after the scheduled ones, and grade 0 as "Any"', () => {
    const { plan } = samplePlan();
    // "Lab" would sort between "Early Lecture" and "Late Seminar" by name
    const lab = makeCourse({ id: '2026-20-LAB', code: 'LAB1000', fullCode: 'LAB1000-01-00', name: 'Lab', meetings: [], timeText: '', grade: '0' });
    const rows = buildExportRows(addToCalendar(plan, lab));
    expect(rows.map((r) => r.name)).toEqual(['Early Lecture', 'Clashing, "Quoted" Course', 'Late Seminar', 'Lab', 'Bookmark Only']);
    expect(rows[3]).toMatchObject({ time: '', grade: 'Any', inCalendar: 'Yes' });
  });

  it('fills "conflicts with" for both sides of a clash only', () => {
    const { plan, early, clash } = samplePlan();
    const rows = buildExportRows(plan);
    const byCode = Object.fromEntries(rows.map((r) => [r.code, r]));
    expect(byCode[early.fullCode].conflictsWith).toBe(`${clash.fullCode} ${clash.name}`);
    expect(byCode[clash.fullCode].conflictsWith).toBe(`${early.fullCode} ${early.name}`);
    expect(byCode['AAA1000-01-00'].conflictsWith).toBe('');
    expect(byCode['DDD4000-01-00'].conflictsWith).toBe('');
  });

  it('includes the useful fields in readable form', () => {
    const { plan } = samplePlan();
    const rows = buildExportRows(plan);
    const late = rows.find((r) => r.code === 'AAA1000-01-00')!;
    expect(late).toMatchObject({
      credits: 3,
      time: 'Thu 15:00–17:50',
      yonseiTime: 'Thu7,8,9',
      room: 'NMH702',
      exchange: 'Eligible',
      cancelled: 'No',
      language: 'English',
      term: '2026-2nd Semester',
    });
    const saved = rows.find((r) => r.code === 'DDD4000-01-00')!;
    expect(saved).toMatchObject({ exchange: 'Not eligible', cancelled: 'Yes' });
    expect(rows.find((r) => r.code === 'CCC3000-01-00')!.professor).toBe('');
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(EXPORT_COLUMNS.map((c) => c.key).sort());
  });

  it('returns no rows for an empty plan', () => {
    expect(buildExportRows(emptyPlan())).toEqual([]);
  });
});

describe('toCsv / toSheetValues', () => {
  it('quotes commas, quotes and newlines and ends lines with CRLF', () => {
    const { plan } = samplePlan();
    const csv = toCsv(buildExportRows(plan));
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe(EXPORT_COLUMNS.map((c) => c.header).join(','));
    expect(csv).toContain('"Clashing, ""Quoted"" Course"');
    expect(csv).toContain('"line one\nline two"');
    expect(csv.endsWith('\r\n')).toBe(true);
  });

  it('keeps spreadsheet apps from running text as a formula (CSV)', () => {
    let plan = emptyPlan();
    plan = saveCourse(plan, makeCourse({ code: 'EVL1000', name: '=HYPERLINK("http://x","click")', professor: '+82 10 1234', notes: '-see notes', subtitle: '@home', credits: 3 }));
    const csv = toCsv(buildExportRows(plan));
    expect(csv).toContain(`"'=HYPERLINK(""http://x"",""click"")"`);
    expect(csv).toContain(`,'+82 10 1234,`);
    expect(csv).toContain(`,'-see notes,`);
    expect(csv).toContain(`,'@home,`);
    // numbers stay numbers, ordinary text is untouched
    expect(csv).toContain(',3,');
    expect(csv).toContain('EVL1000-01-00,');
    // the workbook writes these as typed text cells, so it keeps the original text
    const values = toSheetValues(buildExportRows(plan));
    expect(values[1]).toContain('=HYPERLINK("http://x","click")');
  });

  it('exports the home department rather than a "Study Abroad Course" listing', () => {
    let plan = emptyPlan();
    plan = saveCourse(
      plan,
      makeCourse({
        department: 'Study Abroad Course Graduate',
        courseType: null,
        grade: '0',
        listings: [
          { departmentCode: '4002', department: 'Study Abroad Course Graduate', courseType: null, grade: '0' },
          { departmentCode: '7001', department: 'Graduate School of International Studies', courseType: 'Major Elective', grade: '2' },
        ],
      }),
    );
    expect(buildExportRows(plan)[0]).toMatchObject({ department: 'Graduate School of International Studies', courseType: 'Major Elective', grade: '2' });
  });

  it('builds a header row plus one array per course, keeping credits numeric', () => {
    const { plan } = samplePlan();
    const values = toSheetValues(buildExportRows(plan));
    expect(values).toHaveLength(5);
    expect(values[0]).toEqual(EXPORT_COLUMNS.map((c) => c.header));
    const creditsIndex = EXPORT_COLUMNS.findIndex((c) => c.key === 'credits');
    expect(values[1][creditsIndex]).toBe(2);
  });

  it('names files after the term', () => {
    expect(exportFileName({ year: '2026', semester: '20' }, 'xlsx')).toBe('yonsei-plan-2026-20.xlsx');
  });
});
