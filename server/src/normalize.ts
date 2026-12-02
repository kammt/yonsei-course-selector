/**
 * Maps raw Yonsei rows to the contract in shared/types.ts.
 */
import type {
  CodeItem,
  Course,
  Listing,
  MileageRankRow,
  MileageResult,
  NotesResponse,
  EquivalentsResponse,
} from '../../shared/types.ts';
import { parseMeetings } from './timeParser.ts';
import type { RawRow } from './yonsei/api.ts';

/** Trimmed string, or null when missing/blank. */
export function str(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text === '' ? null : text;
}

/** Finite number, or null. Accepts numeric strings. */
export function num(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function toCodeItems(rows: RawRow[], codeField: string, nameField: string): CodeItem[] {
  const items: CodeItem[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const code = str(row[codeField]);
    if (code === null || seen.has(code)) continue;
    seen.add(code);
    items.push({ code, name: str(row[nameField]) ?? code });
  }
  return items;
}

export function courseId(year: string, semester: string, code: string, section: string, lab: string): string {
  return `${year}-${semester}-${code}-${section}-${lab}`;
}

export function toListing(row: RawRow): Listing {
  return {
    departmentCode: str(row.estblDeprtCd) ?? '',
    department: str(row.estblDeprtNm) ?? '',
    courseType: str(row.subsrtDivNm),
    grade: str(row.hy),
  };
}

const listingKey = (l: Listing) => `${l.departmentCode}|${l.courseType ?? ''}|${l.grade ?? ''}`;

/** One raw row → Course with a single listing. Returns null for rows without a course code. */
export function toCourse(row: RawRow): Course | null {
  const code = str(row.subjtnb);
  const year = str(row.syy);
  const semester = str(row.smtDivCd);
  if (!code || !year || !semester) return null;
  const section = str(row.corseDvclsNo) ?? '';
  const lab = str(row.prctsCorseDvclsNo) ?? '';
  const listing = toListing(row);
  const timeText = str(row.lctreTimeNm) ?? '';
  const roomText = str(row.lecrmNm) ?? '';
  return {
    id: courseId(year, semester, code, section, lab),
    year,
    semester,
    termName: str(row.syySmtDivNm) ?? `${year}-${semester}`,
    sysinst: str(row.sysinstDivCd) ?? '',
    category: str(row.campsBusnsCd) ?? '',
    code,
    section,
    lab,
    fullCode: str(row.subjtnbCorsePrcts) ?? [code, section, lab].join('-'),
    name: str(row.subjtNm) ?? str(row.subjtNm2) ?? str(row.subjtEngNm) ?? code,
    subtitle: str(row.subjtSbtlNm),
    department: listing.department,
    departmentCode: listing.departmentCode,
    courseType: listing.courseType,
    grade: listing.grade,
    listings: [listing],
    campus: str(row.campsDivNm),
    credits: num(row.cdt) ?? 0,
    hours: num(row.rcognHrs),
    professor: str(row.cgprfNm),
    timeText,
    roomText,
    meetings: parseMeetings(timeText, roomText),
    notes: str(row.atntnMattrDesc),
    language: str(row.srclnLctreLangDivNm),
    exchangeEligible: str(row.excstPercpFg) === '1',
    evaluation: str(row.gradeEvlMthdDivNm),
    delivery: str(row.subjtClNm),
    session: str(row.lessnSessnDivNm),
    cancelled: str(row.rmvlcYn) === '1',
    equivalentCode: str(row.usubjtnb),
    changed: {
      time: str(row.subjtChngGudncDivCdTm) === '1',
      room: str(row.subjtChngGudncDivCdPl) === '1',
      professor: str(row.subjtChngGudncDivCdPr) === '1',
    },
    syllabusFileId: str(row.attflUuid),
  };
}

/**
 * Accumulates courses across upstream responses and merges the per-department
 * duplicates of a section into one Course with several listings.
 */
export class CourseCollector {
  private readonly byId = new Map<string, Course>();
  private readonly listingKeys = new Map<string, Set<string>>();
  /** Raw (section, department) pairs seen, used to check fan-out coverage. */
  private readonly rowKeys = new Set<string>();

  static rowKey(row: RawRow): string {
    return [row.syy, row.smtDivCd, row.subjtnb, row.corseDvclsNo, row.prctsCorseDvclsNo, row.estblDeprtCd, row.subsrtDivNm, row.hy]
      .map((v) => str(v) ?? '')
      .join('|');
  }

  hasRow(row: RawRow): boolean {
    return this.rowKeys.has(CourseCollector.rowKey(row));
  }

  /**
   * Adds rows and returns the courses seen for the first time (what a streaming
   * client receives as a `batch`). Rows of an already known section only add a
   * listing to the existing Course.
   */
  add(rows: RawRow[]): Course[] {
    const added: Course[] = [];
    for (const row of rows) {
      const course = toCourse(row);
      if (!course) continue;
      this.rowKeys.add(CourseCollector.rowKey(row));
      const listing = course.listings[0] as Listing;
      const existing = this.byId.get(course.id);
      if (!existing) {
        this.byId.set(course.id, course);
        this.listingKeys.set(course.id, new Set([listingKey(listing)]));
        added.push(course);
        continue;
      }
      const keys = this.listingKeys.get(course.id) as Set<string>;
      const key = listingKey(listing);
      if (keys.has(key)) continue;
      keys.add(key);
      existing.listings.push(listing);
    }
    return added;
  }

  get size(): number {
    return this.byId.size;
  }

  courses(): Course[] {
    return [...this.byId.values()];
  }
}

/** Normalises and de-duplicates a complete list of raw rows. */
export function normalizeCourses(rows: RawRow[]): Course[] {
  const collector = new CourseCollector();
  collector.add(rows);
  return collector.courses();
}

export function toNotes(rows: RawRow[]): NotesResponse['notes'] {
  const notes: NotesResponse['notes'] = [];
  for (const row of rows) {
    const text = str(row.atntnMattrDesc);
    const marker = str(row.atntnMattrCd);
    if (text === null && marker === null) continue;
    notes.push({ marker, text: text ?? '' });
  }
  return notes;
}

export function toEquivalents(rows: RawRow[]): EquivalentsResponse['courses'] {
  const courses: EquivalentsResponse['courses'] = [];
  // Yonsei repeats a course once per curriculum year; identical lines are listed once.
  const seen = new Set<string>();
  for (const row of rows) {
    const code = str(row.subjtnb);
    if (code === null) continue;
    const course = { code, name: str(row.subjtNm) ?? code, credits: num(row.cdt) };
    const key = JSON.stringify(course);
    if (seen.has(key)) continue;
    seen.add(key);
    courses.push(course);
  }
  return courses;
}

const yesNo = (value: unknown): boolean | null => {
  const text = str(value)?.toUpperCase();
  if (text === 'Y' || text === '1') return true;
  if (text === 'N' || text === '0') return false;
  return null;
};

export function toMileageResult(row: RawRow): MileageResult {
  const code = str(row.subjtnb) ?? '';
  const section = str(row.corseDvclsNo) ?? '';
  const lab = str(row.prctsCorseDvclsNo) ?? '';
  return {
    code,
    section,
    lab,
    fullCode: str(row.subjtnbNo) ?? [code, section, lab].join('-'),
    name: str(row.subjtNm) ?? str(row.subjtEngNm) ?? code,
    professor: str(row.cgprfNm),
    timeText: str(row.lctreTimeNm),
    roomText: str(row.lecrmNm),
    campus: str(row.campsDivNm),
    credits: num(row.cdt),
    capacity: num(row.atnlcPercpCnt),
    applicants: num(row.cnt),
    majorQuota: str(row.mjrprPercpCnt),
    gradeQuotas: [1, 2, 3, 4, 5, 6].map((grade) => num(row[`sy${grade}PercpCnt`])),
    exchangeAllowed: yesNo(row.excstPosblYn),
    maxBid: num(row.usePosblMaxMlgVal),
    minMileage: num(row.minMlg),
    maxMileage: num(row.maxMlg),
    avgMileage: num(row.avgMlg),
  };
}

export function toMileageRank(row: RawRow): MileageRankRow | null {
  const rank = num(row.mlgRank);
  if (rank === null) return null;
  return {
    rank,
    mileage: num(row.mlgVal),
    major: str(row.mjsbjYn),
    appliedCourses: num(row.aplySubjcCnt),
    graduating: str(row.grdtnAplyYn),
    firstTime: str(row.fratlcYn),
    totalCreditsRatio: num(row.ttCmpsjCdtRto),
    lastTermCreditsRatio: num(row.jstbfSmtCmpsjCdtRto),
    totalCredits: str(row.ttCmpsjGrdtnCmpsjCdt),
    lastTermCredits: str(row.jstbfSmtCmpsjAtnlcPosblCdt),
    grade: str(row.hy),
    enrolled: str(row.mlgAppcsPrcesDivNm),
    remark: str(row.remrk),
  };
}
