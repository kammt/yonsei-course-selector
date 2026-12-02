import type { Course, Listing, Meeting, SearchMode, Term, Weekday } from '../types';
import { COLUMNS, DEFAULT_COLUMN_VISIBILITY, type SortEntry } from './columns';
import { DEFAULT_FILTERS, type ClientFilters } from './filters';
import { COLOR_COUNT, type Plans, type TermPlan } from './plan';

/** Versioned localStorage key. Keep in sync with the inline theme script in index.html. */
export const STORAGE_KEY = 'yonsei-course-planner:v1';
export const STORAGE_VERSION = 1;

export type ThemeSetting = 'light' | 'dark' | 'system';

export interface BrowseParams {
  category: string;
  college: string;
  department: string;
  grade: string;
  credits: string;
  campus: string;
  totalSearch: string;
}

export interface KeywordParams {
  keywordType: string;
  keyword: string;
}

export const DEFAULT_BROWSE: BrowseParams = {
  category: '',
  college: '',
  department: '',
  grade: '',
  credits: '',
  campus: '',
  totalSearch: '',
};
export const DEFAULT_KEYWORD: KeywordParams = { keywordType: '2', keyword: '' };

/** Everything the user would hate to lose. */
export interface PersistedState {
  version: typeof STORAGE_VERSION;
  theme: ThemeSetting;
  /** null → follow Yonsei's default term from /api/meta. */
  term: Term | null;
  mode: SearchMode;
  /** Form drafts. */
  browse: BrowseParams;
  keyword: KeywordParams;
  /** Last submitted searches (re-run after a reload). */
  submitted: { browse: BrowseParams | null; keyword: KeywordParams | null };
  filters: ClientFilters;
  columns: Record<string, boolean>;
  sort: SortEntry[];
  plans: Plans;
}

export function defaultState(): PersistedState {
  return {
    version: STORAGE_VERSION,
    theme: 'system',
    term: null,
    mode: 'english',
    browse: { ...DEFAULT_BROWSE },
    keyword: { ...DEFAULT_KEYWORD },
    submitted: { browse: null, keyword: null },
    filters: { ...DEFAULT_FILTERS },
    columns: { ...DEFAULT_COLUMN_VISIBILITY },
    sort: [],
    plans: {},
  };
}

// ─────────────────────────────── sanitising helpers ───────────────────────────────

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const strOrNull = (v: unknown): string | null => (isStr(v) && v !== '' ? v : null);
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const strArray = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter(isStr))] : []);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function sanitizeMeeting(v: unknown): Meeting | null {
  if (!isRec(v)) return null;
  const day = v.day;
  if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 6) return null;
  const periods = Array.isArray(v.periods) ? v.periods.filter((p): p is number => Number.isInteger(p)) : [];
  if (periods.length === 0) return null;
  const start = numOrNull(v.start) ?? (8 + periods[0]) * 60;
  const end = numOrNull(v.end) ?? (8 + periods[periods.length - 1]) * 60 + 50;
  return { day: day as Weekday, periods, start, end, room: strOrNull(v.room), parenthesized: v.parenthesized === true };
}

function sanitizeListing(v: unknown): Listing | null {
  if (!isRec(v) || !isStr(v.department)) return null;
  return {
    departmentCode: isStr(v.departmentCode) ? v.departmentCode : '',
    department: v.department,
    courseType: strOrNull(v.courseType),
    grade: strOrNull(v.grade),
  };
}

/** Returns a well-formed Course or null if the essentials are missing. */
export function sanitizeCourse(v: unknown): Course | null {
  if (!isRec(v)) return null;
  for (const key of ['id', 'year', 'semester', 'code', 'name'] as const) {
    if (!isStr(v[key]) || v[key] === '') return null;
  }
  const s = (key: string, fallback = ''): string => (isStr(v[key]) ? (v[key] as string) : fallback);
  const section = s('section', '01');
  const lab = s('lab', '00');
  const changed = isRec(v.changed) ? v.changed : {};
  const listings = Array.isArray(v.listings)
    ? v.listings.map(sanitizeListing).filter((l): l is Listing => l !== null)
    : [];
  return {
    id: s('id'),
    year: s('year'),
    semester: s('semester'),
    termName: s('termName'),
    sysinst: s('sysinst'),
    category: s('category'),
    code: s('code'),
    section,
    lab,
    fullCode: s('fullCode', `${s('code')}-${section}-${lab}`),
    name: s('name'),
    subtitle: strOrNull(v.subtitle),
    department: s('department'),
    departmentCode: s('departmentCode'),
    courseType: strOrNull(v.courseType),
    grade: strOrNull(v.grade),
    listings,
    campus: strOrNull(v.campus),
    credits: numOrNull(v.credits) ?? 0,
    hours: numOrNull(v.hours),
    professor: strOrNull(v.professor),
    timeText: s('timeText'),
    roomText: s('roomText'),
    meetings: Array.isArray(v.meetings)
      ? v.meetings.map(sanitizeMeeting).filter((m): m is Meeting => m !== null)
      : [],
    notes: strOrNull(v.notes),
    language: strOrNull(v.language),
    exchangeEligible: v.exchangeEligible === true,
    evaluation: strOrNull(v.evaluation),
    delivery: strOrNull(v.delivery),
    session: strOrNull(v.session),
    cancelled: v.cancelled === true,
    equivalentCode: strOrNull(v.equivalentCode),
    changed: {
      time: changed.time === true,
      room: changed.room === true,
      professor: changed.professor === true,
    },
    syllabusFileId: strOrNull(v.syllabusFileId),
  };
}

function sanitizePlan(v: unknown, key: string): TermPlan | null {
  if (!isRec(v) || !Array.isArray(v.saved)) return null;
  const seen = new Set<string>();
  const saved: Course[] = [];
  for (const raw of v.saved) {
    const course = sanitizeCourse(raw);
    // A course belongs to the plan of its own term.
    if (!course || seen.has(course.id) || `${course.year}-${course.semester}` !== key) continue;
    seen.add(course.id);
    saved.push(course);
  }
  if (saved.length === 0) return null;
  const calendar = strArray(v.calendar).filter((id) => seen.has(id));
  const colors: Record<string, number> = {};
  const rawColors = isRec(v.colors) ? v.colors : {};
  let next = 0;
  for (const id of seen) {
    const c = rawColors[id];
    if (typeof c === 'number' && Number.isInteger(c) && c >= 0 && c < COLOR_COUNT) colors[id] = c;
    else if (calendar.includes(id)) colors[id] = next++ % COLOR_COUNT;
  }
  return { saved, calendar, colors };
}

export function sanitizePlans(v: unknown): Plans {
  const plans: Plans = {};
  if (!isRec(v)) return plans;
  for (const [key, raw] of Object.entries(v)) {
    if (!/^\d{4}-\w+$/.test(key)) continue;
    const plan = sanitizePlan(raw, key);
    if (plan) plans[key] = plan;
  }
  return plans;
}

const MODES: SearchMode[] = ['english', 'online', 'browse', 'keyword'];

function sanitizeTerm(v: unknown): Term | null {
  if (!isRec(v) || !isStr(v.year) || !isStr(v.semester)) return null;
  if (!/^\d{4}$/.test(v.year) || !/^\w{1,4}$/.test(v.semester)) return null;
  return { year: v.year, semester: v.semester };
}

function sanitizeBrowse(v: unknown): BrowseParams | null {
  if (!isRec(v)) return null;
  const out = { ...DEFAULT_BROWSE };
  for (const key of Object.keys(out) as (keyof BrowseParams)[]) {
    if (isStr(v[key])) out[key] = v[key] as string;
  }
  return out;
}

function sanitizeKeyword(v: unknown): KeywordParams | null {
  if (!isRec(v)) return null;
  return {
    keywordType: isStr(v.keywordType) && v.keywordType ? v.keywordType : DEFAULT_KEYWORD.keywordType,
    keyword: isStr(v.keyword) ? v.keyword : '',
  };
}

export function sanitizeFilters(v: unknown): ClientFilters {
  const d = DEFAULT_FILTERS;
  if (!isRec(v)) return { ...d };
  const days = Array.isArray(v.excludedDays)
    ? [...new Set(v.excludedDays.filter((x): x is Weekday => Number.isInteger(x) && x >= 0 && x <= 6))]
    : [];
  return {
    text: isStr(v.text) ? v.text : d.text,
    exchangeOnly: bool(v.exchangeOnly, d.exchangeOnly),
    categories: Array.isArray(v.categories) ? strArray(v.categories) : [...d.categories],
    excludedDays: days,
    hideUnscheduled: bool(v.hideUnscheduled, d.hideUnscheduled),
    englishOnly: bool(v.englishOnly, d.englishOnly),
    campuses: strArray(v.campuses),
    departments: strArray(v.departments),
    credits: Array.isArray(v.credits) ? [...new Set(v.credits.filter((x): x is number => typeof x === 'number' && Number.isFinite(x)))] : [],
    courseTypes: strArray(v.courseTypes),
    deliveries: strArray(v.deliveries),
    languages: strArray(v.languages),
    hideCancelled: bool(v.hideCancelled, d.hideCancelled),
    hideClashing: bool(v.hideClashing, d.hideClashing),
  };
}

function sanitizeColumns(v: unknown): Record<string, boolean> {
  const out = { ...DEFAULT_COLUMN_VISIBILITY };
  if (!isRec(v)) return out;
  for (const id of Object.keys(out)) if (typeof v[id] === 'boolean') out[id] = v[id] as boolean;
  return out;
}

function sanitizeSort(v: unknown): SortEntry[] {
  if (!Array.isArray(v)) return [];
  const known = new Set(COLUMNS.map((c) => c.id));
  const out: SortEntry[] = [];
  for (const entry of v) {
    if (isRec(entry) && isStr(entry.id) && known.has(entry.id) && entry.id !== 'actions' && !out.some((e) => e.id === entry.id)) {
      out.push({ id: entry.id, desc: entry.desc === true });
    }
  }
  return out;
}

/**
 * Parse whatever is in localStorage. Never throws: corrupt input yields the defaults,
 * and each field falls back on its own, so one bad value cannot take the plan with it.
 * Data written by an unknown version only keeps the saved plans.
 */
export function parseState(raw: string | null | undefined): PersistedState {
  const state = defaultState();
  if (!raw) return state;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return state;
  }
  if (!isRec(data)) return state;
  state.plans = sanitizePlans(data.plans);
  if (data.version !== STORAGE_VERSION) return state;

  if (data.theme === 'light' || data.theme === 'dark' || data.theme === 'system') state.theme = data.theme;
  state.term = sanitizeTerm(data.term);
  if (MODES.includes(data.mode as SearchMode)) state.mode = data.mode as SearchMode;
  state.browse = sanitizeBrowse(data.browse) ?? state.browse;
  state.keyword = sanitizeKeyword(data.keyword) ?? state.keyword;
  if (isRec(data.submitted)) {
    state.submitted = {
      browse: sanitizeBrowse(data.submitted.browse),
      keyword: sanitizeKeyword(data.submitted.keyword),
    };
    if (state.submitted.browse && !state.submitted.browse.category) state.submitted.browse = null;
    if (state.submitted.keyword && state.submitted.keyword.keyword.trim().length < 2) state.submitted.keyword = null;
  }
  state.filters = sanitizeFilters(data.filters);
  state.columns = sanitizeColumns(data.columns);
  state.sort = sanitizeSort(data.sort);
  return state;
}

export function serializeState(state: PersistedState): string {
  return JSON.stringify(state);
}

export function loadState(storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): PersistedState {
  try {
    return parseState(storage?.getItem(STORAGE_KEY));
  } catch {
    return defaultState();
  }
}

export function saveState(state: PersistedState, storage: Pick<Storage, 'setItem'> | undefined = safeStorage()): void {
  try {
    storage?.setItem(STORAGE_KEY, serializeState(state));
  } catch {
    // Quota exceeded or storage disabled: the app keeps working, it just won't persist.
  }
}

function safeStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

// ─────────────────────────────── JSON backup of the plan ───────────────────────────────

export const BACKUP_APP = 'yonsei-course-planner';

export interface PlanBackup {
  app: typeof BACKUP_APP;
  version: typeof STORAGE_VERSION;
  exportedAt: string;
  plans: Plans;
}

export function buildBackup(plans: Plans, now: Date = new Date()): PlanBackup {
  return { app: BACKUP_APP, version: STORAGE_VERSION, exportedAt: now.toISOString(), plans };
}

/** Parse a backup file. Throws an Error with a user-facing message when it is not usable. */
export function parseBackup(text: string): Plans {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  if (!isRec(data) || data.app !== BACKUP_APP || !isRec(data.plans)) {
    throw new Error('This file is not a Yonsei Course Planner backup.');
  }
  const plans = sanitizePlans(data.plans);
  if (Object.keys(plans).length === 0) throw new Error('The backup contains no saved courses.');
  return plans;
}
