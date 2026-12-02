/**
 * Contract between the local server (server/) and the web app (web/).
 * Both sides import these types; change them only in agreement with both sides.
 *
 * All endpoints live under /api and return JSON. Errors are
 * `{ error: string }` with a 4xx/5xx status.
 */

// ───────────────────────────── Terms & code lists ─────────────────────────────

export interface CodeItem {
  /** Value sent to Yonsei, e.g. "10", "s3", "s3209", "%" */
  code: string;
  /** English label shown to the user */
  name: string;
}

export interface Term {
  /** e.g. "2027" */
  year: string;
  /** Yonsei semester code: "10" 1st, "11" summer, "20" 2nd, "21" winter */
  semester: string;
}

/** GET /api/meta */
export interface MetaResponse {
  /** The term Yonsei's own catalog preselects (usually the upcoming semester). */
  defaultTerm: Term;
  semesters: CodeItem[];
  /** Grade/year filter options; first entry is the "all" option (code "%"). */
  grades: CodeItem[];
  /** Credit filter options; first entry is the "all" option (code "%"). */
  credits: CodeItem[];
  campuses: CodeItem[];
  /** Keyword-search types (course code, course title, professor, time, …). */
  keywordTypes: CodeItem[];
  features: {
    /** True if GET /api/syllabus is implemented. */
    syllabus: boolean;
  };
}

/** GET /api/categories?year&semester → top-level "Category" (Undergraduate/Graduate Programs …) */
export interface CategoriesResponse {
  categories: CodeItem[];
}

/** GET /api/colleges?year&semester&category */
export interface CollegesResponse {
  colleges: CodeItem[];
}

/** GET /api/departments?year&semester&category&college */
export interface DepartmentsResponse {
  departments: CodeItem[];
}

// ───────────────────────────────── Courses ─────────────────────────────────

export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = Monday … 6 = Sunday

/** One contiguous block of class time on one day. */
export interface Meeting {
  day: Weekday;
  /** Yonsei periods covered, ascending and contiguous, e.g. [8, 9]. Period n runs (8+n):00–(8+n):50; periods can be 0 or -1. */
  periods: number[];
  /** Minutes from midnight, start of first period (period 1 → 540). */
  start: number;
  /** Minutes from midnight, end of last period (period 1 → 590). */
  end: number;
  /** Best-effort room for this block; null if unknown. */
  room: string | null;
  /** True if Yonsei printed this block in parentheses (secondary session, e.g. lab/practice). */
  parenthesized: boolean;
}

/** A course can be listed under several departments; each listing has its own type/grade. */
export interface Listing {
  departmentCode: string;
  department: string;
  /** Course type in that department, e.g. "Major Elective". */
  courseType: string | null;
  /** Target grade(s) as printed by Yonsei, e.g. "3,4"; "0" means any. */
  grade: string | null;
}

export interface Course {
  /** Stable unique id: `${year}-${semester}-${code}-${section}-${lab}` */
  id: string;
  year: string;
  semester: string;
  /** e.g. "2026-2nd Semester" */
  termName: string;
  /** Yonsei institution code (sysinstDivCd); needed for detail requests. */
  sysinst: string;
  /** Category code (campsBusnsCd): s1 undergraduate, s3 graduate, s2/s4 Mirae, s7 medicine. */
  category: string;
  /** Course code, e.g. "CLC3101" */
  code: string;
  /** Section, e.g. "01" */
  section: string;
  /** Lab/practice section, e.g. "00" */
  lab: string;
  /** e.g. "CLC3101-01-00" */
  fullCode: string;
  name: string;
  subtitle: string | null;
  /** Primary listing (first one Yonsei returned). */
  department: string;
  departmentCode: string;
  courseType: string | null;
  grade: string | null;
  /** All listings including the primary one. */
  listings: Listing[];
  campus: string | null;
  credits: number;
  /** Recognised weekly hours, if given. */
  hours: number | null;
  professor: string | null;
  /** Raw time string from Yonsei, e.g. "Tue8,9,Thu7" */
  timeText: string;
  /** Raw room string from Yonsei */
  roomText: string;
  meetings: Meeting[];
  /** "Other notes" column (restrictions etc.) */
  notes: string | null;
  /** Language of instruction as printed, e.g. "English"; null when Yonsei gives none (usually Korean). */
  language: string | null;
  /** "Available to overseas exchange students" (excstPercpFg === "1") */
  exchangeEligible: boolean;
  /** Grading method, e.g. "Absolute evaluation" */
  evaluation: string | null;
  /** Delivery mode, e.g. "Offline", "Online(real-time)" */
  delivery: string | null;
  /** "Semester", "Session B", … */
  session: string | null;
  cancelled: boolean;
  /** Code grouping equivalent courses (usubjtnb), if any. */
  equivalentCode: string | null;
  /** Yonsei flags a field when it changed after publication. */
  changed: { time: boolean; room: boolean; professor: boolean };
  /**
   * Id of the file the professor uploaded with the syllabus (Yonsei's attflUuid),
   * or null. For such courses the syllabus form often just says "See the
   * attachment". Absent on courses stored before this field existed.
   */
  syllabusFileId?: string | null;
}

export type SearchMode =
  /** Yonsei "Look up all English lectures" — one uncapped request for the whole term. */
  | 'english'
  /** Yonsei "Look up all online lectures". */
  | 'online'
  /** Yonsei's main form: category/college/department/grade/credits/campus/total search. */
  | 'browse'
  /** Yonsei's keyword search (keywordType + keyword). */
  | 'keyword';

/**
 * Query for GET /api/courses and GET /api/courses/stream (same parameters).
 * Empty/omitted optional values mean "all".
 */
export interface CourseQuery {
  mode: SearchMode;
  year: string;
  semester: string;
  /** browse: required. Category code, e.g. "s3". */
  category?: string;
  college?: string;
  department?: string;
  grade?: string;
  credits?: string;
  campus?: string;
  /** browse: Yonsei "Total search" free text. */
  totalSearch?: string;
  /** keyword: one of MetaResponse.keywordTypes codes. */
  keywordType?: string;
  keyword?: string;
  /** "1" bypasses the server cache. */
  refresh?: string;
}

/** GET /api/courses */
export interface CoursesResponse {
  courses: Course[];
  /** True if Yonsei's 200-row cap was hit and the server could not work around it. */
  truncated: boolean;
  /**
   * When a fan-out search stayed capped only in some parts: the names of those
   * parts (departments or colleges). Everything else is then complete. Absent
   * or empty when the whole search is capped (e.g. a keyword search).
   */
  truncatedIn?: string[];
  /** ISO timestamp of when the data was fetched from Yonsei. */
  fetchedAt: string;
  fromCache: boolean;
  /** Number of upstream requests it took (fan-out). */
  upstreamRequests: number;
}

/**
 * GET /api/courses/stream — Server-Sent Events with the same query parameters.
 *   event: progress  data: CourseStreamProgress
 *   event: batch     data: CourseStreamBatch
 *   event: done      data: CourseStreamDone
 *   event: error     data: { error: string }
 * The stream ends after `done` or `error`.
 *
 * A batch carries courses seen for the first time and, in a last batch before
 * `done`, the final version of courses that gained department listings after
 * they were first sent. Clients therefore merge batches by `Course.id` (a later
 * version replaces an earlier one); the merged set equals GET /api/courses.
 */
export interface CourseStreamProgress {
  completed: number;
  total: number;
  /** Human-readable label of what is being fetched, e.g. a department name. */
  label: string;
}
export interface CourseStreamBatch {
  courses: Course[];
}
export type CourseStreamDone = Omit<CoursesResponse, 'courses'> & { count: number };

// ───────────────────────────── Course details ─────────────────────────────

/** Identifies a course for the detail endpoints (sent as query parameters). */
export interface CourseRef {
  year: string;
  semester: string;
  sysinst: string;
  code: string;
  section: string;
  lab: string;
}

/** GET /api/course/description?year&semester&sysinst&code&name */
export interface DescriptionResponse {
  /** Course overview text; empty string if Yonsei has none. */
  description: string;
}

/** GET /api/course/notes?<CourseRef> */
export interface NotesResponse {
  notes: { marker: string | null; text: string }[];
}

/** GET /api/course/equivalents?sysinst&code&equivalentCode */
export interface EquivalentsResponse {
  courses: { code: string; name: string; credits: number | null }[];
}

/** Result of the mileage bidding for one course section in one past term. */
export interface MileageResult {
  /** Course code, section and lab of the section this result is about (a CourseRef together with the term). */
  code: string;
  section: string;
  lab: string;
  /** e.g. "CLC3101-01-00" */
  fullCode: string;
  name: string;
  professor: string | null;
  timeText: string | null;
  roomText: string | null;
  campus: string | null;
  credits: number | null;
  /** Total capacity (정원) */
  capacity: number | null;
  /** Number of applicants (참여인원) */
  applicants: number | null;
  /** Seats for majors incl. double majors, as printed, e.g. "25(Y)" */
  majorQuota: string | null;
  /** Seats reserved per grade 1..6 (0 = none reserved) */
  gradeQuotas: (number | null)[];
  /** Whether exchange students could bid */
  exchangeAllowed: boolean | null;
  /** Max mileage a student may bid on this course */
  maxBid: number | null;
  /** Lowest / highest / average successful bid */
  minMileage: number | null;
  maxMileage: number | null;
  avgMileage: number | null;
}

export interface MileageTerm {
  year: string;
  semester: string;
  /** e.g. "2026-2nd Semester" */
  name: string;
  results: MileageResult[];
}

/** GET /api/course/mileage?<CourseRef> — mileage history across the terms Yonsei offers. */
export interface MileageResponse {
  terms: MileageTerm[];
}

export interface MileageRankRow {
  rank: number;
  mileage: number | null;
  /** "Y(Y)" style flag: major / counted within major quota */
  major: string | null;
  appliedCourses: number | null;
  graduating: string | null;
  firstTime: string | null;
  totalCreditsRatio: number | null;
  lastTermCreditsRatio: number | null;
  totalCredits: string | null;
  lastTermCredits: string | null;
  grade: string | null;
  /** "Y" if the bid succeeded */
  enrolled: string | null;
  remark: string | null;
}

/** GET /api/course/mileage/ranks?<CourseRef> — per-bidder ranking for one section in one term. */
export interface MileageRanksResponse {
  rows: MileageRankRow[];
}

/**
 * GET /api/syllabus?<CourseRef>&category&file — only if MetaResponse.features.syllabus.
 * Returns an HTML page (not JSON) meant to be opened in a new tab; it forwards
 * the browser to Yonsei's syllabus report viewer.
 *
 * `category` is `Course.category`. It selects Yonsei's report template
 * (graduate and undergraduate syllabi use different ones), so clients should
 * always send it; without it the server has to look the course up with an
 * extra keyword search.
 *
 * `file` is `Course.syllabusFileId`, if the course has one: the report then
 * carries Yonsei's own link to the uploaded file.
 */

/**
 * GET /api/syllabus/file?id — `id` is `Course.syllabusFileId`.
 *
 * The file itself is only handed out by Yonsei to browsers that are signed in
 * to its portal, so the server cannot fetch it. To open it, link to
 * GET /api/syllabus/file/open?id: that answers with a redirect to a fresh
 * download link on Yonsei's site.
 */
export interface SyllabusFileResponse {
  /** Name of the uploaded file, e.g. "Syllabus_Fall.pdf"; null if Yonsei gives none. */
  fileName: string | null;
}
