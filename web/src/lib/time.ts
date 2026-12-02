import type { Course, Meeting, Weekday } from '../types';

export const DAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export const DAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export const WEEKDAYS: Weekday[] = [0, 1, 2, 3, 4, 5, 6];

/** Yonsei period n runs (8+n):00–(8+n):50. */
export const periodStart = (period: number): number => (8 + period) * 60;
export const periodEnd = (period: number): number => (8 + period) * 60 + 50;

export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.abs(minutes % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatRange(start: number, end: number): string {
  return `${formatMinutes(start)}–${formatMinutes(end)}`;
}

export function formatMeeting(meeting: Pick<Meeting, 'day' | 'start' | 'end'>): string {
  return `${DAY_SHORT[meeting.day]} ${formatRange(meeting.start, meeting.end)}`;
}

/** "Tue 16:00–17:50, Thu 15:00–15:50"; secondary (parenthesised) sessions are wrapped in brackets. */
export function formatMeetings(meetings: Meeting[]): string {
  return meetings.map((m) => (m.parenthesized ? `(${formatMeeting(m)})` : formatMeeting(m))).join(', ');
}

export function formatPeriods(periods: number[]): string {
  if (periods.length === 0) return '';
  if (periods.length === 1) return `period ${periods[0]}`;
  return `periods ${periods[0]}–${periods[periods.length - 1]}`;
}

/** Sort key: earliest meeting in the week; courses without meetings sort last. */
export function meetingSortKey(course: Pick<Course, 'meetings'>): number {
  let best = Number.POSITIVE_INFINITY;
  for (const m of course.meetings) best = Math.min(best, m.day * 1440 + m.start);
  return best;
}
