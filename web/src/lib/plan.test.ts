import { describe, expect, it } from 'vitest';
import {
  addToCalendar,
  calendarCourses,
  COLOR_COUNT,
  emptyPlan,
  inCalendar,
  isSaved,
  mergePlans,
  planCredits,
  removeFromCalendar,
  saveCourse,
  toggleCalendar,
  toggleSaved,
  unsaveCourse,
  updatePlans,
  type Plans,
} from './plan';
import { makeCourse } from './testing';

describe('plan actions', () => {
  it('save only bookmarks the course', () => {
    const c = makeCourse();
    const plan = saveCourse(emptyPlan(), c);
    expect(isSaved(plan, c.id)).toBe(true);
    expect(inCalendar(plan, c.id)).toBe(false);
  });

  it('adding to the calendar also saves the course', () => {
    const c = makeCourse();
    const plan = addToCalendar(emptyPlan(), c);
    expect(isSaved(plan, c.id)).toBe(true);
    expect(inCalendar(plan, c.id)).toBe(true);
    expect(plan.saved).toHaveLength(1);
  });

  it('removing from the calendar keeps the course saved', () => {
    const c = makeCourse();
    const plan = removeFromCalendar(addToCalendar(emptyPlan(), c), c.id);
    expect(isSaved(plan, c.id)).toBe(true);
    expect(inCalendar(plan, c.id)).toBe(false);
  });

  it('un-saving removes the course from the calendar too', () => {
    const c = makeCourse();
    const other = makeCourse();
    const plan = unsaveCourse(addToCalendar(addToCalendar(emptyPlan(), c), other), c.id);
    expect(isSaved(plan, c.id)).toBe(false);
    expect(inCalendar(plan, c.id)).toBe(false);
    expect(plan.colors[c.id]).toBeUndefined();
    expect(calendarCourses(plan)).toEqual([other]);
  });

  it('toggles behave like the buttons in the UI', () => {
    const c = makeCourse();
    let plan = toggleCalendar(emptyPlan(), c);
    expect(inCalendar(plan, c.id) && isSaved(plan, c.id)).toBe(true);
    plan = toggleCalendar(plan, c);
    expect(inCalendar(plan, c.id)).toBe(false);
    expect(isSaved(plan, c.id)).toBe(true);
    plan = toggleCalendar(plan, c);
    plan = toggleSaved(plan, c);
    expect(plan).toEqual(emptyPlan());
  });

  it('is immutable and idempotent', () => {
    const c = makeCourse();
    const base = emptyPlan();
    const once = addToCalendar(base, c);
    const twice = addToCalendar(once, c);
    expect(base).toEqual(emptyPlan());
    expect(twice.saved).toHaveLength(1);
    expect(twice.calendar).toEqual([c.id]);
    expect(removeFromCalendar(base, 'nope')).toBe(base);
    expect(unsaveCourse(base, 'nope')).toBe(base);
  });

  it('saving again refreshes the stored snapshot', () => {
    const c = makeCourse({ professor: 'OLD' });
    const plan = saveCourse(saveCourse(emptyPlan(), c), { ...c, professor: 'NEW' });
    expect(plan.saved).toHaveLength(1);
    expect(plan.saved[0].professor).toBe('NEW');
  });

  it('gives calendar courses distinct, stable colours', () => {
    const courses = Array.from({ length: COLOR_COUNT }, () => makeCourse());
    let plan = emptyPlan();
    for (const c of courses) plan = addToCalendar(plan, c);
    expect(new Set(Object.values(plan.colors)).size).toBe(COLOR_COUNT);
    const first = courses[0];
    const colour = plan.colors[first.id];
    plan = addToCalendar(removeFromCalendar(plan, first.id), first);
    expect(plan.colors[first.id]).toBe(colour);
  });

  it('sums credits for the calendar and for everything saved', () => {
    let plan = addToCalendar(emptyPlan(), makeCourse({ credits: 3 }));
    plan = addToCalendar(plan, makeCourse({ credits: 2 }));
    plan = saveCourse(plan, makeCourse({ credits: 6 }));
    expect(planCredits(plan)).toEqual({ calendar: 5, saved: 11 });
  });
});

describe('plans per term', () => {
  it('updates the plan of one term and drops it once it is empty', () => {
    const c = makeCourse({ year: '2026', semester: '10' });
    let plans: Plans = {};
    plans = updatePlans(plans, '2026-10', (p) => addToCalendar(p, c));
    expect(Object.keys(plans)).toEqual(['2026-10']);
    plans = updatePlans(plans, '2026-10', (p) => unsaveCourse(p, c.id));
    expect(plans).toEqual({});
  });

  it('merges an imported backup without losing existing courses', () => {
    const a = makeCourse();
    const b = makeCourse();
    const c = makeCourse({ year: '2026', semester: '10' });
    const existing: Plans = { '2026-20': saveCourse(emptyPlan(), a) };
    const incoming: Plans = {
      '2026-20': addToCalendar(addToCalendar(emptyPlan(), a), b),
      '2026-10': saveCourse(emptyPlan(), c),
    };
    const merged = mergePlans(existing, incoming);
    expect(merged['2026-20'].saved.map((x) => x.id)).toEqual([a.id, b.id]);
    expect(merged['2026-20'].calendar).toEqual([a.id, b.id]);
    expect(merged['2026-10'].saved).toEqual([c]);
    expect(existing['2026-20'].calendar).toEqual([]);
  });

  it('restores a backup into an empty plan exactly, calendar order and colours included', () => {
    const [a, b, c] = ['A', 'B', 'C'].map((code) => makeCourse({ id: `2026-20-${code}`, code }));
    // b went onto the calendar first, a after it, a third course came and went in between
    let plan = addToCalendar(saveCourse(emptyPlan(), a), b);
    plan = addToCalendar(plan, c);
    plan = addToCalendar(plan, a);
    plan = unsaveCourse(plan, c.id);
    expect(plan.colors).toEqual({ [b.id]: 0, [a.id]: 2 });
    const backup: Plans = { '2026-20': plan };
    expect(mergePlans({}, backup)).toEqual(backup);
    // a course that is already on the calendar keeps the colour it has
    const mine: Plans = { '2026-20': addToCalendar(emptyPlan(), a) };
    expect(mergePlans(mine, backup)['2026-20'].colors[a.id]).toBe(0);
  });
});
