import { useMemo } from 'react';
import { buildSlotIndex, conflictMap, findConflictPairs, type ConflictPair, type SlotIndex } from '../lib/conflicts';
import { applyFilters, type FilterContext } from '../lib/filters';
import { calendarCourses, type TermPlan } from '../lib/plan';
import type { Course } from '../types';
import { selectPlan, useApp } from './app';

export interface PlanInfo {
  plan: TermPlan;
  savedIds: Set<string>;
  calendarIds: Set<string>;
  calendar: Course[];
  slotIndex: SlotIndex;
  pairs: ConflictPair[];
  /** course id → calendar courses it clashes with (calendar courses only). */
  conflicts: Map<string, Course[]>;
}

const cache = new WeakMap<TermPlan, PlanInfo>();

/** Everything derived from a plan, computed once per plan object and shared by all components. */
export function planInfo(plan: TermPlan): PlanInfo {
  let info = cache.get(plan);
  if (!info) {
    const calendar = calendarCourses(plan);
    const pairs = findConflictPairs(calendar);
    info = {
      plan,
      savedIds: new Set(plan.saved.map((c) => c.id)),
      calendarIds: new Set(plan.calendar),
      calendar,
      slotIndex: buildSlotIndex(calendar),
      pairs,
      conflicts: conflictMap(pairs),
    };
    cache.set(plan, info);
  }
  return info;
}

export function usePlanInfo(): PlanInfo {
  const plan = useApp(selectPlan);
  return planInfo(plan);
}

/** The filter context of the current mode + plan. */
export function useFilterContext(): FilterContext {
  const mode = useApp((s) => s.mode);
  const { slotIndex } = usePlanInfo();
  return useMemo(() => ({ slotIndex, applyCategory: mode !== 'browse' }), [slotIndex, mode]);
}

export function useFilteredCourses(): { all: Course[]; filtered: Course[]; ctx: FilterContext } {
  const all = useApp((s) => s.results.courses);
  const filters = useApp((s) => s.filters);
  const ctx = useFilterContext();
  const filtered = useMemo(() => applyFilters(all, filters, ctx), [all, filters, ctx]);
  return { all, filtered, ctx };
}
