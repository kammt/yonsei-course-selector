/**
 * Query-string validation. Everything that reaches Yonsei is checked here first.
 */
import type { CourseQuery, CourseRef, SearchMode } from '../../shared/types.ts';

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

export const SEMESTER_CODES = ['10', '11', '20', '21'] as const;
export const SEARCH_MODES: readonly SearchMode[] = ['english', 'online', 'browse', 'keyword'];

/** Hard-coded in Yonsei's page (docs/yonsei-api.md). */
export const KEYWORD_TYPES = [
  { code: '1', name: 'Course code' },
  { code: '2', name: 'Course title' },
  { code: '3', name: 'Professor' },
  { code: '4', name: 'Class time' },
  { code: '5', name: 'English lecture' },
  { code: '6', name: 'Course overview' },
] as const;
/** Keyword types for which Yonsei's page accepts digits in the keyword. */
const DIGITS_ALLOWED = new Set(['1', '2', '4', '5']);

/** Codes Yonsei uses for categories, colleges, departments, institutions … */
const CODE = /^[A-Za-z0-9]{1,12}$/;
const MAX_TEXT = 100;

export type Params = Record<string, string | undefined>;

export function paramsFromSearch(search: URLSearchParams): Params {
  const params: Params = {};
  for (const [key, value] of search) {
    if (!(key in params)) params[key] = value;
  }
  return params;
}

const text = (params: Params, name: string): string => (params[name] ?? '').trim();

function requireYear(params: Params): string {
  const year = text(params, 'year');
  if (!/^\d{4}$/.test(year)) throw new HttpError(400, '"year" must be a 4-digit year, e.g. 2026');
  return year;
}

function requireSemester(params: Params): string {
  const semester = text(params, 'semester');
  if (!(SEMESTER_CODES as readonly string[]).includes(semester)) {
    throw new HttpError(400, `"semester" must be one of ${SEMESTER_CODES.join(', ')} (10 = 1st, 11 = summer, 20 = 2nd, 21 = winter)`);
  }
  return semester;
}

function code(params: Params, name: string, required: boolean): string {
  const value = text(params, name);
  if (value === '') {
    if (required) throw new HttpError(400, `"${name}" is required`);
    return '';
  }
  if (!CODE.test(value)) throw new HttpError(400, `"${name}" is not a valid code`);
  return value;
}

/** A filter where "%" or empty means "all". */
function filterCode(params: Params, name: string, pattern: RegExp): string {
  const value = text(params, name);
  if (value === '' || value === '%') return '';
  if (!pattern.test(value)) throw new HttpError(400, `"${name}" is not a valid code`);
  return value;
}

function freeText(params: Params, name: string): string {
  const value = text(params, name);
  if (value.length > MAX_TEXT) throw new HttpError(400, `"${name}" is too long (max ${MAX_TEXT} characters)`);
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new HttpError(400, `"${name}" contains control characters`);
  return value;
}

export const isRefresh = (params: Params): boolean => text(params, 'refresh') === '1';

export function parseTerm(params: Params): { year: string; semester: string } {
  return { year: requireYear(params), semester: requireSemester(params) };
}

export function parseCollegesQuery(params: Params) {
  return { ...parseTerm(params), category: code(params, 'category', true) };
}

export function parseDepartmentsQuery(params: Params) {
  return { ...parseCollegesQuery(params), college: code(params, 'college', true) };
}

/** A validated course query with every optional field present ('' = all). */
export interface NormalizedCourseQuery {
  mode: SearchMode;
  year: string;
  semester: string;
  category: string;
  college: string;
  department: string;
  grade: string;
  credits: string;
  campus: string;
  totalSearch: string;
  keywordType: string;
  keyword: string;
}

export function parseCourseQuery(params: Params): NormalizedCourseQuery {
  const mode = text(params, 'mode') as SearchMode;
  if (!SEARCH_MODES.includes(mode)) throw new HttpError(400, `"mode" must be one of ${SEARCH_MODES.join(', ')}`);
  const { year, semester } = parseTerm(params);

  const query: NormalizedCourseQuery = {
    mode,
    year,
    semester,
    category: '',
    college: '',
    department: '',
    grade: '',
    credits: '',
    campus: '',
    totalSearch: '',
    keywordType: '',
    keyword: '',
  };

  if (mode === 'browse') {
    query.category = code(params, 'category', false);
    if (query.category === '') throw new HttpError(400, 'browse mode requires "category"');
    query.college = code(params, 'college', false);
    query.department = code(params, 'department', false);
    if (query.department !== '' && query.college === '') {
      throw new HttpError(400, '"department" requires "college"');
    }
    query.grade = filterCode(params, 'grade', /^[0-9]$/);
    query.credits = filterCode(params, 'credits', /^([0-9]|\*)$/);
    query.campus = filterCode(params, 'campus', /^[A-Za-z0-9]{1,4}$/);
    query.totalSearch = freeText(params, 'totalSearch');
  } else if (mode === 'keyword') {
    query.keywordType = text(params, 'keywordType');
    if (!KEYWORD_TYPES.some((type) => type.code === query.keywordType)) {
      throw new HttpError(400, `keyword mode requires "keywordType" (one of ${KEYWORD_TYPES.map((t) => t.code).join(', ')})`);
    }
    query.keyword = freeText(params, 'keyword');
    if (query.keyword.length < 2) throw new HttpError(400, 'keyword mode requires a "keyword" of at least 2 characters');
    if (!DIGITS_ALLOWED.has(query.keywordType) && /\d/.test(query.keyword)) {
      throw new HttpError(400, 'Yonsei does not accept digits in the keyword for this keyword type');
    }
  }
  // english / online: Yonsei ignores every other filter, so they are dropped
  // here (which also lets all such requests share one cache entry).
  return query;
}

const _typecheck: (q: NormalizedCourseQuery) => CourseQuery = (q) => q;
void _typecheck;

function sectionPart(params: Params, name: string): string {
  const value = text(params, name);
  if (!/^[A-Za-z0-9]{1,4}$/.test(value)) throw new HttpError(400, `"${name}" is required (e.g. "01")`);
  return value;
}

function requireSysinst(params: Params): string {
  const value = text(params, 'sysinst');
  if (!/^[A-Za-z0-9]{1,4}$/.test(value)) throw new HttpError(400, '"sysinst" is required (e.g. "H1")');
  return value;
}

function requireCourseCode(params: Params, name = 'code'): string {
  const value = text(params, name);
  if (!/^[A-Za-z0-9]{2,12}$/.test(value)) throw new HttpError(400, `"${name}" is required (e.g. "CLC3101")`);
  return value;
}

export function parseCourseRef(params: Params): CourseRef {
  return {
    ...parseTerm(params),
    sysinst: requireSysinst(params),
    code: requireCourseCode(params),
    section: sectionPart(params, 'section'),
    lab: sectionPart(params, 'lab'),
  };
}

/** Yonsei's id of an uploaded file (attflUuid): 32 hex digits. */
const FILE_ID = /^[A-Za-z0-9]{16,64}$/;

/** A required file id (`name` is the query parameter carrying it). */
export function parseFileId(params: Params, name = 'id'): string {
  const value = text(params, name);
  if (!FILE_ID.test(value)) throw new HttpError(400, `"${name}" must be the id of an uploaded file`);
  return value;
}

export function parseDescriptionQuery(params: Params) {
  return {
    ...parseTerm(params),
    sysinst: requireSysinst(params),
    code: requireCourseCode(params),
    // Only used by Yonsei as a display hint; never rejected, just tidied.
    name: (params.name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300),
  };
}

export function parseEquivalentsQuery(params: Params) {
  const equivalentCode = text(params, 'equivalentCode');
  if (equivalentCode !== '' && !CODE.test(equivalentCode)) throw new HttpError(400, '"equivalentCode" is not a valid code');
  return { sysinst: requireSysinst(params), code: requireCourseCode(params), equivalentCode };
}
