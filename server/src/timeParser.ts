/**
 * Parses Yonsei's time string (`lctreTimeNm`, e.g. "Tue8,9,Thu7", "Mon1,2/(Thu1,2)")
 * and room string (`lecrmNm`, e.g. "IVHB301/(ILHB506)") into Meeting blocks.
 * See "Time and room strings" in docs/yonsei-api.md.
 *
 * Never throws: anything unparseable simply yields no meetings.
 */
import type { Meeting, Weekday } from '../../shared/types.ts';

const DAY_INDEX: Record<string, Weekday> = { mon: 0, tue: 1, wed: 2, thu: 3, fri: 4, sat: 5, sun: 6 };
const TOKEN = /^(mon|tue|wed|thu|fri|sat|sun)?\s*(-?\d+)$/i;

interface Segment {
  parenthesized: boolean;
  text: string;
}

/** Splits on `separator` characters that are not inside parentheses. */
export function splitTopLevel(input: string, separator = '/'): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of input) {
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === separator && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

/** Splits a block into its top-level plain / parenthesized segments, in order. */
export function splitSegments(block: string): Segment[] {
  const segments: Segment[] = [];
  let depth = 0;
  let current = '';
  const flush = (parenthesized: boolean) => {
    if (parenthesized || current.trim() !== '') segments.push({ parenthesized, text: current.trim() });
    current = '';
  };
  for (const ch of block) {
    if (ch === '(') {
      if (depth === 0) flush(false);
      else current += ch;
      depth++;
    } else if (ch === ')' && depth > 0) {
      depth--;
      if (depth === 0) flush(true);
      else current += ch;
    } else {
      current += ch;
    }
  }
  // Unbalanced "(": keep what follows it, still flagged as parenthesized.
  if (depth > 0) flush(true);
  else flush(false);
  return segments;
}

/** Reads "Mon6,7,Thu6,7" into [day, period] pairs, skipping anything unreadable. */
function readPeriods(text: string): { day: Weekday; period: number }[] {
  const result: { day: Weekday; period: number }[] = [];
  let day: Weekday | null = null;
  for (const raw of text.split(/[,/]/)) {
    const match = TOKEN.exec(raw.trim());
    if (!match) continue;
    if (match[1]) day = DAY_INDEX[match[1].toLowerCase()] ?? null;
    if (day === null) continue;
    const period = Number(match[2]);
    if (!Number.isInteger(period) || period < -8 || period > 15) continue; // must fit inside one day
    result.push({ day, period });
  }
  return result;
}

const clean = (room: string | undefined): string | null => {
  const trimmed = (room ?? '').trim();
  return trimmed === '' ? null : trimmed;
};

/** "(Tennis Court (Hard))" → "Tennis Court (Hard)"; leaves "A(B)" and "(A)(B)" alone. */
function stripOuterParens(room: string): string {
  const trimmed = room.trim();
  if (!trimmed.startsWith('(') || !trimmed.endsWith(')')) return trimmed;
  let depth = 0;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '(') depth++;
    else if (trimmed[i] === ')') depth--;
    if (depth === 0 && i < trimmed.length - 1) return trimmed; // closes before the end
  }
  return depth === 0 ? trimmed.slice(1, -1).trim() : trimmed;
}

/**
 * Rooms for the segments of one time block, mirroring its ( ) structure.
 * Returns null when the room block does not line up with the time block.
 */
function roomsForBlock(timeSegments: Segment[], roomBlock: string): (string | null)[] | null {
  const only = timeSegments.length === 1 ? timeSegments[0] : undefined;
  if (only) {
    // The room itself may contain parentheses ("Pre-recorded lecture(Unable to take other class)").
    return [clean(only.parenthesized ? stripOuterParens(roomBlock) : roomBlock)];
  }
  const roomSegments = splitSegments(roomBlock);
  if (
    roomSegments.length === timeSegments.length &&
    roomSegments.every((segment, i) => segment.parenthesized === timeSegments[i]?.parenthesized)
  ) {
    return roomSegments.map((segment) => clean(segment.text));
  }
  // Two segments where the plain room contains parentheses of its own, e.g.
  // "Tennis Court (Hard)(Tennis Court (Hard))" for "Fri3(Fri4)".
  if (timeSegments.length === 2 && roomSegments.length > 2) {
    const [first, second] = timeSegments;
    const trimmed = roomBlock.trim();
    if (first && second && !first.parenthesized && second.parenthesized && roomSegments.at(-1)?.parenthesized) {
      const tail = roomSegments.at(-1)!.text;
      const head = trimmed.slice(0, trimmed.length - tail.length - 2);
      if (trimmed.endsWith(`(${tail})`)) return [clean(head), clean(tail)];
    }
    if (first && second && first.parenthesized && !second.parenthesized && roomSegments[0]?.parenthesized) {
      const head = roomSegments[0].text;
      if (trimmed.startsWith(`(${head})`)) return [clean(head), clean(trimmed.slice(head.length + 2))];
    }
  }
  return null;
}

interface Slot {
  day: Weekday;
  period: number;
  room: string | null;
  parenthesized: boolean;
}

function parseSlots(timeText: string, roomText: string): Slot[] {
  const wholeRoom = clean(roomText);
  const timeBlocks = splitTopLevel(timeText, '/');
  const roomBlocks = splitTopLevel(roomText, '/');
  const blocksAlign = timeBlocks.length === roomBlocks.length;

  const slots: Slot[] = [];
  timeBlocks.forEach((timeBlock, blockIndex) => {
    const segments = splitSegments(timeBlock);
    if (segments.length === 0) return;
    const rooms = blocksAlign ? roomsForBlock(segments, roomBlocks[blockIndex] ?? '') : null;
    segments.forEach((segment, segmentIndex) => {
      // Fall back to the whole room string when the structures do not line up.
      const room = rooms ? (rooms[segmentIndex] ?? null) : wholeRoom;
      for (const { day, period } of readPeriods(segment.text)) {
        slots.push({ day, period, room, parenthesized: segment.parenthesized });
      }
    });
  });
  return slots;
}

/**
 * Builds meetings: periods on the same day with the same parenthesized flag
 * (and the same room) are merged when contiguous; gaps start a new meeting.
 * The result is sorted by day, then start time.
 */
export function parseMeetings(timeText: string | null | undefined, roomText: string | null | undefined): Meeting[] {
  try {
    const time = typeof timeText === 'string' ? timeText.trim() : '';
    const room = typeof roomText === 'string' ? roomText.trim() : '';
    if (time === '') return [];

    const groups = new Map<string, { day: Weekday; room: string | null; parenthesized: boolean; periods: Set<number> }>();
    for (const slot of parseSlots(time, room)) {
      const key = `${slot.day}|${slot.parenthesized ? 1 : 0}|${slot.room ?? '\u0000'}`;
      let group = groups.get(key);
      if (!group) {
        group = { day: slot.day, room: slot.room, parenthesized: slot.parenthesized, periods: new Set() };
        groups.set(key, group);
      }
      group.periods.add(slot.period);
    }

    const meetings: Meeting[] = [];
    for (const group of groups.values()) {
      const sorted = [...group.periods].sort((a, b) => a - b);
      let run: number[] = [];
      const flush = () => {
        const first = run[0];
        const last = run.at(-1);
        if (first === undefined || last === undefined) return;
        meetings.push({
          day: group.day,
          periods: run,
          start: (8 + first) * 60,
          end: (8 + last) * 60 + 50,
          room: group.room,
          parenthesized: group.parenthesized,
        });
      };
      for (const period of sorted) {
        const previous = run.at(-1);
        if (previous !== undefined && period !== previous + 1) {
          flush();
          run = [];
        }
        run.push(period);
      }
      flush();
    }

    meetings.sort((a, b) => a.day - b.day || a.start - b.start || Number(a.parenthesized) - Number(b.parenthesized));
    return meetings;
  } catch {
    return [];
  }
}
