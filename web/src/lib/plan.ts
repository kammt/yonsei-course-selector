import type { Course } from '../types';
import { termKey } from './terms';

/** Number of distinct calendar colours (see .course-color-N in index.css). */
export const COLOR_COUNT = 10;

/** The plan of one term (year + semester). */
export interface TermPlan {
  /** Full snapshots, so the plan renders without the network. Order = order saved. */
  saved: Course[];
  /** Ids of saved courses that are on the calendar. */
  calendar: string[];
  /** Stable colour index per course id. */
  colors: Record<string, number>;
}

/** All plans, keyed by `${year}-${semester}`. */
export type Plans = Record<string, TermPlan>;

export const emptyPlan = (): TermPlan => ({ saved: [], calendar: [], colors: {} });

export const isSaved = (plan: TermPlan, id: string): boolean => plan.saved.some((c) => c.id === id);
export const inCalendar = (plan: TermPlan, id: string): boolean => plan.calendar.includes(id);

function nextColor(plan: TermPlan): number {
  const used = new Array<number>(COLOR_COUNT).fill(0);
  for (const id of plan.calendar) {
    const color = plan.colors[id];
    if (color != null && color >= 0 && color < COLOR_COUNT) used[color]++;
  }
  let best = 0;
  for (let i = 1; i < COLOR_COUNT; i++) if (used[i] < used[best]) best = i;
  return best;
}

/** Bookmark a course (refreshes the stored snapshot if it is already saved). */
export function saveCourse(plan: TermPlan, course: Course): TermPlan {
  if (isSaved(plan, course.id)) {
    return { ...plan, saved: plan.saved.map((c) => (c.id === course.id ? course : c)) };
  }
  return { ...plan, saved: [...plan.saved, course] };
}

/** Remove a bookmark — which also takes the course off the calendar. */
export function unsaveCourse(plan: TermPlan, id: string): TermPlan {
  if (!isSaved(plan, id) && !inCalendar(plan, id)) return plan;
  const colors = { ...plan.colors };
  delete colors[id];
  return {
    saved: plan.saved.filter((c) => c.id !== id),
    calendar: plan.calendar.filter((x) => x !== id),
    colors,
  };
}

/** Put a course on the calendar — which also saves it. */
export function addToCalendar(plan: TermPlan, course: Course): TermPlan {
  const saved = saveCourse(plan, course);
  if (inCalendar(saved, course.id)) return saved;
  const colors = saved.colors[course.id] != null ? saved.colors : { ...saved.colors, [course.id]: nextColor(saved) };
  return { ...saved, calendar: [...saved.calendar, course.id], colors };
}

/** Take a course off the calendar; it stays saved. */
export function removeFromCalendar(plan: TermPlan, id: string): TermPlan {
  if (!inCalendar(plan, id)) return plan;
  return { ...plan, calendar: plan.calendar.filter((x) => x !== id) };
}

export const toggleSaved = (plan: TermPlan, course: Course): TermPlan =>
  isSaved(plan, course.id) ? unsaveCourse(plan, course.id) : saveCourse(plan, course);

export const toggleCalendar = (plan: TermPlan, course: Course): TermPlan =>
  inCalendar(plan, course.id) ? removeFromCalendar(plan, course.id) : addToCalendar(plan, course);

export function calendarCourses(plan: TermPlan): Course[] {
  const ids = new Set(plan.calendar);
  return plan.saved.filter((c) => ids.has(c.id));
}

export function planCredits(plan: TermPlan): { calendar: number; saved: number } {
  const ids = new Set(plan.calendar);
  let calendar = 0;
  let saved = 0;
  for (const c of plan.saved) {
    saved += c.credits;
    if (ids.has(c.id)) calendar += c.credits;
  }
  return { calendar, saved };
}

export const colorOf = (plan: TermPlan, id: string): number => plan.colors[id] ?? 0;

/** Apply `update` to the plan of the course's own term. */
export function updatePlans(plans: Plans, key: string, update: (plan: TermPlan) => TermPlan): Plans {
  const current = plans[key] ?? emptyPlan();
  const next = update(current);
  if (next === current) return plans;
  if (next.saved.length === 0) {
    const { [key]: _removed, ...rest } = plans;
    return rest;
  }
  return { ...plans, [key]: next };
}

export const planKeyOf = (course: Pick<Course, 'year' | 'semester'>): string => termKey(course);

/**
 * Merge imported plans into the existing ones (union per term; imported snapshots win).
 * Into an empty plan this restores the backup as it was, calendar order and colours included.
 */
export function mergePlans(existing: Plans, incoming: Plans): Plans {
  const out: Plans = { ...existing };
  for (const [key, plan] of Object.entries(incoming)) {
    let merged = out[key] ?? emptyPlan();
    for (const course of plan.saved) merged = saveCourse(merged, course);
    for (const id of plan.calendar) {
      const course = plan.saved.find((c) => c.id === id);
      if (!course) continue;
      const color = plan.colors[id];
      if (merged.colors[id] == null && color != null) merged = { ...merged, colors: { ...merged.colors, [id]: color } };
      merged = addToCalendar(merged, course);
    }
    if (merged.saved.length > 0) out[key] = merged;
  }
  return out;
}

export function countSaved(plans: Plans): number {
  return Object.values(plans).reduce((n, p) => n + p.saved.length, 0);
}
