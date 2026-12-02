import { describe, expect, it } from 'vitest';
import { buildSlotIndex, clashesWith, conflictMap, findConflictPairs, findOverlaps } from './conflicts';
import { makeCourse, meeting } from './testing';

describe('findOverlaps', () => {
  it('finds shared (day, period) slots and groups them into contiguous blocks', () => {
    const a = makeCourse({ meetings: [meeting(1, [1, 2, 3]), meeting(3, [7])] });
    const b = makeCourse({ meetings: [meeting(1, [2, 3, 4]), meeting(3, [7, 8])] });
    expect(findOverlaps(a, b)).toEqual([
      { day: 1, periods: [2, 3], start: 600, end: 710 },
      { day: 3, periods: [7], start: 900, end: 950 },
    ]);
  });

  it('splits non-contiguous shared periods on the same day', () => {
    const a = makeCourse({ meetings: [meeting(0, [1, 2, 3, 4, 5])] });
    const b = makeCourse({ meetings: [meeting(0, [1]), meeting(0, [4, 5])] });
    expect(findOverlaps(a, b).map((o) => o.periods)).toEqual([[1], [4, 5]]);
  });

  it('does not report the same period on different days, or adjacent periods', () => {
    const a = makeCourse({ meetings: [meeting(0, [1, 2])] });
    expect(findOverlaps(a, makeCourse({ meetings: [meeting(1, [1, 2])] }))).toEqual([]);
    expect(findOverlaps(a, makeCourse({ meetings: [meeting(0, [3, 4])] }))).toEqual([]);
  });

  it('handles period 0 and -1 and parenthesised (secondary) sessions', () => {
    const a = makeCourse({ meetings: [meeting(5, [-1, 0, 1])] });
    const b = makeCourse({ meetings: [meeting(5, [0], null, true)] });
    expect(findOverlaps(a, b)).toEqual([{ day: 5, periods: [0], start: 480, end: 530 }]);
  });

  it('never clashes when a course has no meetings', () => {
    expect(findOverlaps(makeCourse({ meetings: [] }), makeCourse())).toEqual([]);
  });
});

describe('findConflictPairs / conflictMap', () => {
  it('lists each clashing pair once', () => {
    const a = makeCourse({ meetings: [meeting(1, [1, 2, 3])] });
    const b = makeCourse({ meetings: [meeting(1, [3, 4])] });
    const c = makeCourse({ meetings: [meeting(2, [1])] });
    const d = makeCourse({ meetings: [meeting(1, [1]), meeting(2, [1])] });
    const pairs = findConflictPairs([a, b, c, d]);
    expect(pairs.map((p) => [p.a.id, p.b.id])).toEqual([
      [a.id, b.id],
      [a.id, d.id],
      [c.id, d.id],
    ]);
    const map = conflictMap(pairs);
    expect(map.get(a.id)?.map((x) => x.id)).toEqual([b.id, d.id]);
    expect(map.get(d.id)?.map((x) => x.id)).toEqual([a.id, c.id]);
    expect(map.has(b.id)).toBe(true);
  });

  it('returns nothing for a clash-free calendar', () => {
    const pairs = findConflictPairs([
      makeCourse({ meetings: [meeting(0, [1, 2])] }),
      makeCourse({ meetings: [meeting(0, [3, 4])] }),
    ]);
    expect(pairs).toEqual([]);
  });
});

describe('slot index', () => {
  it('reports the calendar courses a candidate would clash with, excluding itself', () => {
    const inCal = makeCourse({ meetings: [meeting(1, [1, 2, 3])] });
    const other = makeCourse({ meetings: [meeting(4, [5])] });
    const index = buildSlotIndex([inCal, other]);
    const candidate = makeCourse({ meetings: [meeting(1, [3]), meeting(4, [5])] });
    expect(clashesWith(candidate, index).map((c) => c.id).sort()).toEqual([inCal.id, other.id].sort());
    expect(clashesWith(inCal, index)).toEqual([]);
    expect(clashesWith(makeCourse({ meetings: [meeting(2, [1])] }), index)).toEqual([]);
  });
});
