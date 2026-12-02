import type { CodeItem, Course, Weekday } from '../types';
import { clashesWith, type SlotIndex } from './conflicts';
import { DAY_SHORT } from './time';

/** Client-side filters applied to the loaded results. Empty arrays mean "no restriction". */
export interface ClientFilters {
  text: string;
  /** Only courses open to overseas exchange students. */
  exchangeOnly: boolean;
  /** Category codes (s1, s3, …). */
  categories: string[];
  /** Blacklisted weekdays: a course is hidden if any meeting falls on one of them. */
  excludedDays: Weekday[];
  /** Hide courses without scheduled meetings. */
  hideUnscheduled: boolean;
  englishOnly: boolean;
  campuses: string[];
  departments: string[];
  credits: number[];
  courseTypes: string[];
  deliveries: string[];
  languages: string[];
  hideCancelled: boolean;
  /** Hide courses that clash with the calendar of the current plan. */
  hideClashing: boolean;
}

export const DEFAULT_CATEGORY = 's3';

export const DEFAULT_FILTERS: ClientFilters = {
  text: '',
  exchangeOnly: true,
  categories: [DEFAULT_CATEGORY],
  excludedDays: [],
  hideUnscheduled: false,
  englishOnly: false,
  campuses: [],
  departments: [],
  credits: [],
  courseTypes: [],
  deliveries: [],
  languages: [],
  hideCancelled: true,
  hideClashing: false,
};

export interface FilterContext {
  /** Occupied calendar slots (for hideClashing). */
  slotIndex: SlotIndex;
  /**
   * Whether the category filter applies. It is switched off in browse mode, where the
   * category is already part of the search itself.
   */
  applyCategory: boolean;
}

/** Key used in facet filters for a missing (null) value. */
export const NONE = '';

export const isEnglish = (course: Pick<Course, 'language'>): boolean =>
  course.language != null && /english/i.test(course.language);

const haystacks = new WeakMap<Course, string>();
function haystack(course: Course): string {
  let text = haystacks.get(course);
  if (text === undefined) {
    text = [
      course.name,
      course.subtitle,
      course.code,
      course.fullCode,
      course.professor,
      course.department,
      ...course.listings.map((l) => l.department),
      course.notes,
    ]
      .filter(Boolean)
      .join('\n')
      .toLowerCase();
    haystacks.set(course, text);
  }
  return text;
}

export function matchesText(course: Course, text: string): boolean {
  const tokens = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const hay = haystack(course);
  return tokens.every((token) => hay.includes(token));
}

const includesValue = (selected: string[], value: string | null): boolean => selected.includes(value ?? NONE);

export function courseDepartments(course: Course): string[] {
  const names = new Set<string>([course.department]);
  for (const l of course.listings) names.add(l.department);
  return [...names].filter(Boolean);
}

export function courseTypes(course: Course): (string | null)[] {
  const types = new Set<string | null>([course.courseType]);
  for (const l of course.listings) types.add(l.courseType);
  return [...types];
}

export function matchesFilters(course: Course, f: ClientFilters, ctx: FilterContext): boolean {
  if (f.exchangeOnly && !course.exchangeEligible) return false;
  if (f.hideCancelled && course.cancelled) return false;
  if (ctx.applyCategory && f.categories.length > 0 && !f.categories.includes(course.category)) return false;
  if (f.englishOnly && !isEnglish(course)) return false;
  if (f.hideUnscheduled && course.meetings.length === 0) return false;
  if (f.excludedDays.length > 0 && course.meetings.some((m) => f.excludedDays.includes(m.day))) return false;
  if (f.campuses.length > 0 && !includesValue(f.campuses, course.campus)) return false;
  if (f.credits.length > 0 && !f.credits.includes(course.credits)) return false;
  if (f.deliveries.length > 0 && !includesValue(f.deliveries, course.delivery)) return false;
  if (f.languages.length > 0 && !includesValue(f.languages, course.language)) return false;
  if (f.departments.length > 0 && !courseDepartments(course).some((d) => f.departments.includes(d))) return false;
  if (f.courseTypes.length > 0 && !courseTypes(course).some((t) => includesValue(f.courseTypes, t))) return false;
  if (f.hideClashing && clashesWith(course, ctx.slotIndex).length > 0) return false;
  if (f.text.trim() !== '' && !matchesText(course, f.text)) return false;
  return true;
}

export function applyFilters(courses: Course[], f: ClientFilters, ctx: FilterContext): Course[] {
  return courses.filter((course) => matchesFilters(course, f, ctx));
}

// ───────────────────────────── active filters (chips) ─────────────────────────────

export interface ActiveFilter {
  key: keyof ClientFilters;
  label: string;
  /** Patch that switches this filter off. */
  clear: Partial<ClientFilters>;
}

const summarize = (values: string[], max = 2): string =>
  values.length <= max ? values.join(', ') : `${values.slice(0, max).join(', ')} +${values.length - max}`;

export function activeFilters(f: ClientFilters, ctx: FilterContext, categories: CodeItem[] = []): ActiveFilter[] {
  const out: ActiveFilter[] = [];
  const catName = (code: string) => categories.find((c) => c.code === code)?.name ?? code;
  if (f.text.trim()) out.push({ key: 'text', label: `Text: “${f.text.trim()}”`, clear: { text: '' } });
  if (f.exchangeOnly) out.push({ key: 'exchangeOnly', label: 'Exchange-eligible only', clear: { exchangeOnly: false } });
  if (ctx.applyCategory && f.categories.length > 0) {
    out.push({ key: 'categories', label: `Category: ${summarize(f.categories.map(catName))}`, clear: { categories: [] } });
  }
  if (f.excludedDays.length > 0) {
    const days = [...f.excludedDays].sort((a, b) => a - b).map((d) => DAY_SHORT[d]);
    out.push({ key: 'excludedDays', label: `Not on ${days.join(', ')}`, clear: { excludedDays: [] } });
  }
  if (f.hideUnscheduled) out.push({ key: 'hideUnscheduled', label: 'Scheduled only', clear: { hideUnscheduled: false } });
  if (f.englishOnly) out.push({ key: 'englishOnly', label: 'English lectures only', clear: { englishOnly: false } });
  if (f.campuses.length > 0) out.push({ key: 'campuses', label: `Campus: ${summarize(f.campuses.map(noneLabel))}`, clear: { campuses: [] } });
  if (f.departments.length > 0) out.push({ key: 'departments', label: `Department: ${summarize(f.departments, 1)}`, clear: { departments: [] } });
  if (f.credits.length > 0) {
    out.push({ key: 'credits', label: `Credits: ${[...f.credits].sort((a, b) => a - b).join(', ')}`, clear: { credits: [] } });
  }
  if (f.courseTypes.length > 0) out.push({ key: 'courseTypes', label: `Type: ${summarize(f.courseTypes.map(noneLabel))}`, clear: { courseTypes: [] } });
  if (f.deliveries.length > 0) out.push({ key: 'deliveries', label: `Delivery: ${summarize(f.deliveries.map(noneLabel))}`, clear: { deliveries: [] } });
  if (f.languages.length > 0) out.push({ key: 'languages', label: `Language: ${summarize(f.languages.map(noneLabel))}`, clear: { languages: [] } });
  if (f.hideCancelled) out.push({ key: 'hideCancelled', label: 'Cancelled hidden', clear: { hideCancelled: false } });
  if (f.hideClashing) out.push({ key: 'hideClashing', label: 'Clashes hidden', clear: { hideClashing: false } });
  return out;
}

export const noneLabel = (value: string): string => (value === NONE ? 'Not specified' : value);

// ─────────────────────────────────── facets ───────────────────────────────────

export interface FacetOption<V extends string | number = string> {
  value: V;
  label: string;
  count: number;
}

export interface Facets {
  categories: FacetOption[];
  campuses: FacetOption[];
  departments: FacetOption[];
  credits: FacetOption<number>[];
  courseTypes: FacetOption[];
  deliveries: FacetOption[];
  languages: FacetOption[];
}

function countInto<V extends string | number>(map: Map<V, number>, value: V) {
  map.set(value, (map.get(value) ?? 0) + 1);
}

function toOptions(map: Map<string, number>, label: (v: string) => string = noneLabel): FacetOption[] {
  return [...map.entries()]
    .map(([value, count]) => ({ value, label: label(value), count }))
    .sort((a, b) => (a.value === NONE ? 1 : b.value === NONE ? -1 : a.label.localeCompare(b.label)));
}

/** Distinct values (with counts) found in the loaded courses, used as filter options. */
export function buildFacets(courses: Course[], categories: CodeItem[] = []): Facets {
  const cat = new Map<string, number>();
  const campus = new Map<string, number>();
  const dept = new Map<string, number>();
  const credits = new Map<number, number>();
  const types = new Map<string, number>();
  const delivery = new Map<string, number>();
  const language = new Map<string, number>();
  for (const c of courses) {
    countInto(cat, c.category);
    countInto(campus, c.campus ?? NONE);
    for (const d of courseDepartments(c)) countInto(dept, d);
    countInto(credits, c.credits);
    for (const t of courseTypes(c)) countInto(types, t ?? NONE);
    countInto(delivery, c.delivery ?? NONE);
    countInto(language, c.language ?? NONE);
  }
  // Categories keep Yonsei's order and include ones without loaded courses.
  const categoryOptions: FacetOption[] = categories.map((c) => ({ value: c.code, label: c.name, count: cat.get(c.code) ?? 0 }));
  for (const [code, count] of cat) {
    if (!categories.some((c) => c.code === code)) categoryOptions.push({ value: code, label: code, count });
  }
  return {
    categories: categoryOptions,
    campuses: toOptions(campus),
    departments: toOptions(dept),
    credits: [...credits.entries()].map(([value, count]) => ({ value, label: String(value), count })).sort((a, b) => a.value - b.value),
    courseTypes: toOptions(types),
    deliveries: toOptions(delivery),
    languages: toOptions(language),
  };
}
