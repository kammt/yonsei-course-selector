import type { Course, Meeting, Weekday } from '../types';

export interface CalendarEntry {
  course: Course;
  meeting: Meeting;
  /** Preview of a course that is not on the calendar (hovered table row). */
  ghost: boolean;
}

export interface PositionedEntry extends CalendarEntry {
  /** Column index within its overlap cluster and the cluster's column count. */
  column: number;
  columns: number;
}

export const DEFAULT_START_HOUR = 9;
export const DEFAULT_END_HOUR = 18;

/** Hour range shown: 09:00–18:00 by default, extended to fit earlier/later meetings. */
export function hourRange(meetings: Pick<Meeting, 'start' | 'end'>[]): { startHour: number; endHour: number } {
  let startHour = DEFAULT_START_HOUR;
  let endHour = DEFAULT_END_HOUR;
  for (const m of meetings) {
    startHour = Math.min(startHour, Math.floor(m.start / 60));
    endHour = Math.max(endHour, Math.ceil(m.end / 60));
  }
  return { startHour: Math.max(0, startHour), endHour: Math.min(24, endHour) };
}

/** Mon–Fri always; Saturday/Sunday only when a meeting needs them. */
export function visibleDays(meetings: Pick<Meeting, 'day'>[]): Weekday[] {
  const last = meetings.reduce((max, m) => Math.max(max, m.day), 4);
  const days: Weekday[] = [];
  for (let d = 0; d <= last; d++) days.push(d as Weekday);
  return days;
}

/** Side-by-side layout for the entries of one day: overlapping entries share the width. */
export function layoutDay(entries: CalendarEntry[]): PositionedEntry[] {
  const sorted = [...entries].sort(
    (a, b) => a.meeting.start - b.meeting.start || b.meeting.end - a.meeting.end || a.course.id.localeCompare(b.course.id),
  );
  const out: PositionedEntry[] = [];
  let cluster: PositionedEntry[] = [];
  let columnEnds: number[] = [];
  let clusterEnd = -1;
  const flush = () => {
    for (const entry of cluster) entry.columns = columnEnds.length;
    out.push(...cluster);
    cluster = [];
    columnEnds = [];
    clusterEnd = -1;
  };
  for (const entry of sorted) {
    if (cluster.length > 0 && entry.meeting.start >= clusterEnd) flush();
    let column = columnEnds.findIndex((end) => end <= entry.meeting.start);
    if (column === -1) {
      column = columnEnds.length;
      columnEnds.push(entry.meeting.end);
    } else {
      columnEnds[column] = entry.meeting.end;
    }
    clusterEnd = Math.max(clusterEnd, entry.meeting.end);
    cluster.push({ ...entry, column, columns: 1 });
  }
  flush();
  return out;
}
