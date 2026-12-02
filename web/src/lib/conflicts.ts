import type { Course, Weekday } from '../types';
import { periodEnd, periodStart } from './time';

/** Two courses clash when they share a (day, period). */
export const slotKey = (day: number, period: number): string => `${day}:${period}`;

export function courseSlots(course: Pick<Course, 'meetings'>): string[] {
  const slots = new Set<string>();
  for (const meeting of course.meetings) {
    for (const period of meeting.periods) slots.add(slotKey(meeting.day, period));
  }
  return [...slots];
}

export interface Overlap {
  day: Weekday;
  /** Shared periods, ascending and contiguous. */
  periods: number[];
  start: number;
  end: number;
}

/** Shared (day, period) slots of two courses, grouped into contiguous blocks. */
export function findOverlaps(a: Pick<Course, 'meetings'>, b: Pick<Course, 'meetings'>): Overlap[] {
  const slotsB = new Set(courseSlots(b));
  const byDay = new Map<Weekday, Set<number>>();
  for (const meeting of a.meetings) {
    for (const period of meeting.periods) {
      if (!slotsB.has(slotKey(meeting.day, period))) continue;
      let set = byDay.get(meeting.day);
      if (!set) byDay.set(meeting.day, (set = new Set()));
      set.add(period);
    }
  }
  const overlaps: Overlap[] = [];
  for (const day of [...byDay.keys()].sort((x, y) => x - y)) {
    const periods = [...byDay.get(day)!].sort((x, y) => x - y);
    let run: number[] = [];
    const flush = () => {
      if (run.length === 0) return;
      overlaps.push({ day, periods: run, start: periodStart(run[0]), end: periodEnd(run[run.length - 1]) });
      run = [];
    };
    for (const period of periods) {
      if (run.length > 0 && period !== run[run.length - 1] + 1) flush();
      run.push(period);
    }
    flush();
  }
  return overlaps;
}

export interface ConflictPair {
  a: Course;
  b: Course;
  overlaps: Overlap[];
}

/** Every clashing pair among the given (calendar) courses. */
export function findConflictPairs(courses: Course[]): ConflictPair[] {
  const pairs: ConflictPair[] = [];
  for (let i = 0; i < courses.length; i++) {
    for (let j = i + 1; j < courses.length; j++) {
      const overlaps = findOverlaps(courses[i], courses[j]);
      if (overlaps.length > 0) pairs.push({ a: courses[i], b: courses[j], overlaps });
    }
  }
  return pairs;
}

/** Map of course id → the courses it clashes with. */
export function conflictMap(pairs: ConflictPair[]): Map<string, Course[]> {
  const map = new Map<string, Course[]>();
  const add = (id: string, other: Course) => {
    const list = map.get(id);
    if (list) list.push(other);
    else map.set(id, [other]);
  };
  for (const pair of pairs) {
    add(pair.a.id, pair.b);
    add(pair.b.id, pair.a);
  }
  return map;
}

export type SlotIndex = Map<string, Course[]>;

/** Index of the calendar's occupied slots, for fast "would this clash?" lookups over thousands of rows. */
export function buildSlotIndex(calendarCourses: Course[]): SlotIndex {
  const index: SlotIndex = new Map();
  for (const course of calendarCourses) {
    for (const slot of courseSlots(course)) {
      const list = index.get(slot);
      if (list) list.push(course);
      else index.set(slot, [course]);
    }
  }
  return index;
}

/** Calendar courses that share a slot with `course` (never the course itself). */
export function clashesWith(course: Pick<Course, 'id' | 'meetings'>, index: SlotIndex): Course[] {
  if (index.size === 0 || course.meetings.length === 0) return [];
  const found = new Map<string, Course>();
  for (const meeting of course.meetings) {
    for (const period of meeting.periods) {
      const occupants = index.get(slotKey(meeting.day, period));
      if (!occupants) continue;
      for (const other of occupants) if (other.id !== course.id) found.set(other.id, other);
    }
  }
  return [...found.values()];
}
