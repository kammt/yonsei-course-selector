import { describe, expect, it } from 'vitest';
import { hourRange, layoutDay, visibleDays, type CalendarEntry } from './calendarLayout';
import { previousTerms, termLabel, yearOptions } from './terms';
import { makeCourse, meeting } from './testing';
import { formatMeetings, formatMinutes, meetingSortKey } from './time';

describe('time formatting', () => {
  it('formats minutes and meetings', () => {
    expect(formatMinutes(540)).toBe('09:00');
    expect(formatMinutes(1070)).toBe('17:50');
    expect(formatMeetings([meeting(1, [8, 9]), meeting(3, [7], null, true)])).toBe('Tue 16:00–17:50, (Thu 15:00–15:50)');
    expect(formatMeetings([])).toBe('');
  });
  it('sorts unscheduled courses last', () => {
    expect(meetingSortKey(makeCourse({ meetings: [meeting(2, [1])] }))).toBe(2 * 1440 + 540);
    expect(meetingSortKey(makeCourse({ meetings: [] }))).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('terms', () => {
  it('offers the previous regular semesters', () => {
    expect(previousTerms({ year: '2027', semester: '10' })).toEqual([
      { year: '2026', semester: '20' },
      { year: '2026', semester: '10' },
    ]);
    expect(previousTerms({ year: '2026', semester: '20' })).toEqual([
      { year: '2026', semester: '10' },
      { year: '2025', semester: '20' },
    ]);
    expect(previousTerms({ year: '2026', semester: '21' }, 1)).toEqual([{ year: '2026', semester: '20' }]);
    expect(previousTerms({ year: '2026', semester: '11' }, 1)).toEqual([{ year: '2026', semester: '10' }]);
  });
  it('labels terms and lists years', () => {
    expect(termLabel({ year: '2026', semester: '20' })).toBe('2026 2nd Semester');
    expect(termLabel({ year: '2026', semester: '20' }, [{ code: '20', name: 'Autumn' }])).toBe('2026 Autumn');
    expect(yearOptions('2027', '2015', 3)).toEqual(['2027', '2026', '2025', '2015']);
  });
});

describe('calendar layout', () => {
  const entry = (day: 0 | 1 | 2 | 3 | 4 | 5 | 6, periods: number[]): CalendarEntry => {
    const m = meeting(day, periods);
    return { course: makeCourse({ meetings: [m] }), meeting: m, ghost: false };
  };

  it('shows 09:00–18:00 by default and stretches for early or late classes', () => {
    expect(hourRange([])).toEqual({ startHour: 9, endHour: 18 });
    expect(hourRange([meeting(0, [1, 2])])).toEqual({ startHour: 9, endHour: 18 });
    expect(hourRange([meeting(0, [-1, 0]), meeting(2, [10, 11, 12])])).toEqual({ startHour: 7, endHour: 21 });
  });

  it('shows Mon–Fri, adding weekend days only when needed', () => {
    expect(visibleDays([])).toEqual([0, 1, 2, 3, 4]);
    expect(visibleDays([meeting(5, [1])])).toEqual([0, 1, 2, 3, 4, 5]);
    expect(visibleDays([meeting(6, [1])])).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('puts overlapping entries side by side and leaves the others full width', () => {
    const a = entry(1, [1, 2, 3]);
    const b = entry(1, [3, 4]);
    const c = entry(1, [7]);
    const laid = layoutDay([c, b, a]);
    const find = (e: CalendarEntry) => laid.find((x) => x.course.id === e.course.id)!;
    expect([find(a).column, find(a).columns]).toEqual([0, 2]);
    expect([find(b).column, find(b).columns]).toEqual([1, 2]);
    expect([find(c).column, find(c).columns]).toEqual([0, 1]);
  });

  it('reuses a column once its entry has ended', () => {
    const a = entry(0, [1, 2, 3, 4]);
    const b = entry(0, [1]);
    const c = entry(0, [3]);
    const laid = layoutDay([a, b, c]);
    expect(laid.map((x) => x.column)).toEqual([0, 1, 1]);
    expect(laid.every((x) => x.columns === 2)).toBe(true);
  });
});
