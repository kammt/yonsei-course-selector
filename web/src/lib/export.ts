import type { Course, Term } from '../types';
import { homeListing } from './courses';
import { conflictMap, findConflictPairs } from './conflicts';
import { calendarCourses, type TermPlan } from './plan';
import { formatMeetings, meetingSortKey } from './time';

export interface ExportColumn {
  key: string;
  header: string;
  /** Column width in characters (xlsx). */
  width: number;
  numeric?: boolean;
}

export const EXPORT_COLUMNS: ExportColumn[] = [
  { key: 'code', header: 'Course code', width: 16 },
  { key: 'name', header: 'Course name', width: 44 },
  { key: 'subtitle', header: 'Subtitle', width: 28 },
  { key: 'credits', header: 'Credits', width: 8, numeric: true },
  { key: 'professor', header: 'Professor', width: 24 },
  { key: 'time', header: 'Time', width: 34 },
  { key: 'room', header: 'Room', width: 18 },
  { key: 'inCalendar', header: 'In calendar', width: 12 },
  { key: 'conflictsWith', header: 'Conflicts with', width: 36 },
  { key: 'department', header: 'Department', width: 40 },
  { key: 'campus', header: 'Campus', width: 20 },
  { key: 'courseType', header: 'Course type', width: 18 },
  { key: 'grade', header: 'Grade', width: 8 },
  { key: 'language', header: 'Language', width: 12 },
  { key: 'exchange', header: 'Exchange students', width: 18 },
  { key: 'evaluation', header: 'Evaluation', width: 22 },
  { key: 'delivery', header: 'Delivery mode', width: 26 },
  { key: 'session', header: 'Session', width: 12 },
  { key: 'notes', header: 'Notes', width: 40 },
  { key: 'cancelled', header: 'Cancelled', width: 10 },
  { key: 'yonseiTime', header: 'Time (Yonsei periods)', width: 22 },
  { key: 'term', header: 'Term', width: 20 },
];

export type ExportRow = Record<string, string | number>;

const yesNo = (v: boolean): string => (v ? 'Yes' : 'No');

/** One row per saved course: calendar courses first (in weekly order, those without a fixed time last), then the rest by name. */
export function buildExportRows(plan: TermPlan): ExportRow[] {
  const onCalendar = new Set(plan.calendar);
  const conflicts = conflictMap(findConflictPairs(calendarCourses(plan)));
  const sorted = [...plan.saved].sort((a, b) => {
    const ca = onCalendar.has(a.id) ? 0 : 1;
    const cb = onCalendar.has(b.id) ? 0 : 1;
    if (ca !== cb) return ca - cb;
    if (ca === 0) {
      const ka = meetingSortKey(a);
      const kb = meetingSortKey(b);
      if (ka !== kb) return ka < kb ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
  });
  return sorted.map((c: Course) => {
    const home = homeListing(c);
    return {
      code: c.fullCode,
      name: c.name,
      subtitle: c.subtitle ?? '',
      credits: c.credits,
      professor: c.professor ?? '',
      time: formatMeetings(c.meetings),
      room: c.roomText,
      inCalendar: yesNo(onCalendar.has(c.id)),
      conflictsWith: (conflicts.get(c.id) ?? []).map((o) => `${o.fullCode} ${o.name}`).join('; '),
      department: home.department,
      campus: c.campus ?? '',
      courseType: home.courseType ?? '',
      grade: home.grade === '0' ? 'Any' : (home.grade ?? ''),
      language: c.language ?? '',
      exchange: c.exchangeEligible ? 'Eligible' : 'Not eligible',
      evaluation: c.evaluation ?? '',
      delivery: c.delivery ?? '',
      session: c.session ?? '',
      notes: c.notes ?? '',
      cancelled: yesNo(c.cancelled),
      yonseiTime: c.timeText,
      term: c.termName || `${c.year}-${c.semester}`,
    };
  });
}

/**
 * Spreadsheet apps run a CSV text cell as a formula when it starts with one of
 * these. A leading apostrophe makes them show the text instead (the .xlsx
 * export does not need this: its cells are typed as text).
 */
const FORMULA_START = /^[=+\-@\t\r]/;

function csvCell(value: string | number): string {
  let text = String(value);
  if (typeof value === 'string' && FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** RFC 4180 CSV (CRLF line ends). The caller adds a BOM so Excel reads it as UTF-8. */
export function toCsv(rows: ExportRow[], columns: ExportColumn[] = EXPORT_COLUMNS): string {
  const lines = [columns.map((c) => csvCell(c.header)).join(',')];
  for (const row of rows) lines.push(columns.map((c) => csvCell(row[c.key] ?? '')).join(','));
  return lines.join('\r\n') + '\r\n';
}

/** Header row + data rows as plain cell values (the xlsx writer adds styling). */
export function toSheetValues(rows: ExportRow[], columns: ExportColumn[] = EXPORT_COLUMNS): (string | number)[][] {
  return [columns.map((c) => c.header), ...rows.map((row) => columns.map((c) => row[c.key] ?? ''))];
}

export function exportFileName(term: Term, extension: string): string {
  return `yonsei-plan-${term.year}-${term.semester}.${extension}`;
}
