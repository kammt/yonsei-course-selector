import { describe, expect, it } from 'vitest';
import { parseMeetings, splitSegments, splitTopLevel } from '../src/timeParser.ts';
import { sample } from './helpers.ts';

/** Compact form for assertions: "day:periods@room" with "(p)" for parenthesized blocks. */
const brief = (time: string, room: string) =>
  parseMeetings(time, room).map((m) => `${m.day}:${m.periods.join(',')}@${m.room}${m.parenthesized ? '(p)' : ''}`);

describe('parseMeetings — documented shapes', () => {
  it('parses a plain multi-day string and merges contiguous periods', () => {
    expect(parseMeetings('Tue8,9,Thu7', 'DWHAB102')).toEqual([
      { day: 1, periods: [8, 9], start: 16 * 60, end: 17 * 60 + 50, room: 'DWHAB102', parenthesized: false },
      { day: 3, periods: [7], start: 15 * 60, end: 15 * 60 + 50, room: 'DWHAB102', parenthesized: false },
    ]);
  });

  it('maps period 1 to 09:00–09:50', () => {
    const [meeting] = parseMeetings('Mon1', 'A');
    expect(meeting).toMatchObject({ day: 0, start: 540, end: 590 });
  });

  it('maps every weekday name', () => {
    expect(parseMeetings('Mon1,Tue1,Wed1,Thu1,Fri1,Sat1,Sun1', '').map((m) => m.day)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('handles periods 0 and -1', () => {
    expect(parseMeetings('Wed-1,0', 'X')).toEqual([
      { day: 2, periods: [-1, 0], start: 7 * 60, end: 8 * 60 + 50, room: 'X', parenthesized: false },
    ]);
    expect(parseMeetings('Sat-1,0,1', 'X')[0]).toMatchObject({ day: 5, periods: [-1, 0, 1], start: 420, end: 590 });
  });

  it('splits non-contiguous periods on the same day into separate meetings', () => {
    expect(brief('Mon1,2,5,6', 'R1')).toEqual(['0:1,2@R1', '0:5,6@R1']);
  });

  it('assigns rooms per "/" block', () => {
    expect(brief('Mon8,9/Wed12', 'A/B')).toEqual(['0:8,9@A', '2:12@B']);
    expect(brief('Fri5/Fri14,15', 'BizH101/Pre-recorded lecture')).toEqual(['4:5@BizH101', '4:14,15@Pre-recorded lecture']);
  });

  it('keeps blocks in different rooms apart even when contiguous', () => {
    expect(brief('Fri7/Fri8/Fri15', 'BizHB208/Pre-recorded lecture(Unable to take other class)/Pre-recorded lecture')).toEqual([
      '4:7@BizHB208',
      '4:8@Pre-recorded lecture(Unable to take other class)',
      '4:15@Pre-recorded lecture',
    ]);
  });

  it('marks trailing parenthesized sessions', () => {
    expect(parseMeetings('Wed2,3(Wed4,5)', 'SSH307(SSH307)')).toEqual([
      { day: 2, periods: [2, 3], start: 600, end: 710, room: 'SSH307', parenthesized: false },
      { day: 2, periods: [4, 5], start: 720, end: 830, room: 'SSH307', parenthesized: true },
    ]);
  });

  it('marks leading parenthesized sessions', () => {
    expect(brief('(Mon9)Wed4,5,6', '(IVHB203)IVHB203')).toEqual(['0:9@IVHB203(p)', '2:4,5,6@IVHB203']);
  });

  it('combines "/" and parentheses', () => {
    expect(brief('(Tue1,2)/Thu1,2', '(ILHB506)/IVHB301')).toEqual(['1:1,2@ILHB506(p)', '3:1,2@IVHB301']);
    expect(brief('Mon1,2/(Thu1,2)', 'IVHB301/(ILHB506)')).toEqual(['0:1,2@IVHB301', '3:1,2@ILHB506(p)']);
    expect(brief('(Tue3)Tue4/Thu3,4', '(DWHMB103)DWHMB103/Pre-recorded lecture')).toEqual([
      '1:3@DWHMB103(p)',
      '1:4@DWHMB103',
      '3:3,4@Pre-recorded lecture',
    ]);
    expect(brief('Tue5(Tue6)/Thu5,6', 'DWHMB103(DWHMB103)/Pre-recorded lecture')).toEqual([
      '1:5@DWHMB103',
      '1:6@DWHMB103(p)',
      '3:5,6@Pre-recorded lecture',
    ]);
  });

  it('handles a fully parenthesized multi-day string', () => {
    expect(brief('(Mon6,7,8,9,10,11,Thu6,7,8,9,10,11)', '(Lab1)')).toEqual(['0:6,7,8,9,10,11@Lab1(p)', '3:6,7,8,9,10,11@Lab1(p)']);
  });

  it('keeps parentheses that belong to the room name', () => {
    expect(brief('(Fri3,4)', '(Tennis Court (Hard))')).toEqual(['4:3,4@Tennis Court (Hard)(p)']);
    expect(brief('Wed1/Fri1,2', 'NMH104/Pre-recorded lecture(Unable to take other class)')).toEqual([
      '2:1@NMH104',
      '4:1,2@Pre-recorded lecture(Unable to take other class)',
    ]);
    expect(brief('Tue3/(Wed8)', 'IVHB209/(Pre-recorded lecture(Unable to take other class))')).toEqual([
      '1:3@IVHB209',
      '2:8@Pre-recorded lecture(Unable to take other class)(p)',
    ]);
    expect(brief('Fri3(Fri4)', 'Tennis Court (Hard)(Tennis Court (Hard))')).toEqual(['4:3@Tennis Court (Hard)', '4:4@Tennis Court (Hard)(p)']);
  });

  it('falls back to the whole room string when the structures do not line up', () => {
    // two time blocks, one room → same room everywhere, so the periods merge
    expect(brief('Fri6/Fri7', 'Nur104')).toEqual(['4:6,7@Nur104']);
    expect(brief('Mon1/Wed1', 'A/B/C')).toEqual(['0:1@A/B/C', '2:1@A/B/C']);
    expect(brief('Mon1(Mon2)', 'OnlyOne')).toEqual(['0:1@OnlyOne', '0:2@OnlyOne(p)']);
  });

  it('uses null for an empty room', () => {
    expect(brief('Mon1,2', '')).toEqual(['0:1,2@null']);
    expect(parseMeetings('Mon1,2', null)[0]?.room).toBeNull();
    expect(brief('Mon1/Tue2', 'A/')).toEqual(['0:1@A', '1:2@null']);
  });

  it('returns no meetings for empty or unparseable input and never throws', () => {
    expect(parseMeetings('', '')).toEqual([]);
    expect(parseMeetings(null, null)).toEqual([]);
    expect(parseMeetings(undefined, 'Room')).toEqual([]);
    expect(parseMeetings('TBA', 'Room')).toEqual([]);
    expect(parseMeetings('To be announced (see notes)', '')).toEqual([]);
    for (const junk of ['(((', ')))', '/', '//', '(Mon', 'Mon)', 'Mon', '1,2,3', 'Mon1,,2', 'Mon1,x,3', '(/)', 'Mon99999999999999999999']) {
      expect(() => parseMeetings(junk, junk)).not.toThrow();
    }
    expect(() => parseMeetings(42 as unknown as string, {} as unknown as string)).not.toThrow();
  });

  it('salvages what it can from partly broken input', () => {
    expect(brief('Mon1,x,2', 'R')).toEqual(['0:1,2@R']);
    expect(brief('(Mon3', 'R')).toEqual(['0:3@R(p)']);
    expect(brief('mon1, TUE2', 'R')).toEqual(['0:1@R', '1:2@R']);
  });

  it('sorts meetings by day and start time', () => {
    expect(brief('Thu7,Tue8,9,Mon3', 'R')).toEqual(['0:3@R', '1:8,9@R', '3:7@R']);
  });
});

describe('parseMeetings — every recorded time/room pair', () => {
  const pairs = sample<{ time: string; room: string }[]>('time-room-pairs.json');
  const WEEKDAY = /Mon|Tue|Wed|Thu|Fri|Sat|Sun/;

  it('has the recorded pairs', () => {
    expect(pairs.length).toBeGreaterThan(1000);
  });

  it('never throws, finds every period, and yields meetings whenever there is a weekday', () => {
    for (const { time, room } of pairs) {
      let meetings: ReturnType<typeof parseMeetings> = [];
      expect(() => {
        meetings = parseMeetings(time, room);
      }, `threw for ${JSON.stringify({ time, room })}`).not.toThrow();

      if (time.trim() !== '' && WEEKDAY.test(time)) {
        expect(meetings.length, `no meetings for ${JSON.stringify({ time, room })}`).toBeGreaterThanOrEqual(1);
      }
      const expectedPeriods = (time.match(/-?\d+/g) ?? []).length;
      const parsedPeriods = meetings.reduce((sum, meeting) => sum + meeting.periods.length, 0);
      expect(parsedPeriods, `period count for ${JSON.stringify({ time, room })}`).toBe(expectedPeriods);
    }
  });

  it('produces well-formed meetings', () => {
    for (const { time, room } of pairs) {
      for (const meeting of parseMeetings(time, room)) {
        const context = JSON.stringify({ time, room });
        expect(meeting.day, context).toBeGreaterThanOrEqual(0);
        expect(meeting.day, context).toBeLessThanOrEqual(6);
        expect(meeting.periods.length, context).toBeGreaterThan(0);
        meeting.periods.forEach((period, i) => {
          if (i > 0) expect(period, context).toBe((meeting.periods[i - 1] as number) + 1);
        });
        expect(meeting.start, context).toBe((8 + (meeting.periods[0] as number)) * 60);
        expect(meeting.end, context).toBe((8 + (meeting.periods.at(-1) as number)) * 60 + 50);
        expect(meeting.start, context).toBeGreaterThanOrEqual(0);
        expect(meeting.end, context).toBeLessThanOrEqual(24 * 60);
        if (meeting.room !== null) expect(meeting.room.trim(), context).not.toBe('');
        if (room.trim() === '') expect(meeting.room, context).toBeNull();
      }
    }
  });

  it('assigns a room from the right "/" block whenever the block counts match', () => {
    for (const { time, room } of pairs) {
      const timeBlocks = splitTopLevel(time);
      const roomBlocks = splitTopLevel(room);
      if (timeBlocks.length < 2 || timeBlocks.length !== roomBlocks.length) continue;
      for (const meeting of parseMeetings(time, room)) {
        // a per-block room never contains a top-level "/"
        if (meeting.room !== null) expect(splitTopLevel(meeting.room).length, JSON.stringify({ time, room })).toBe(1);
      }
    }
  });

  it('flags a meeting as parenthesized exactly when its time segment is', () => {
    for (const { time, room } of pairs) {
      const expected = splitTopLevel(time)
        .flatMap((block) => splitSegments(block))
        .filter((segment) => segment.parenthesized)
        .reduce((sum, segment) => sum + (segment.text.match(/-?\d+/g) ?? []).length, 0);
      const actual = parseMeetings(time, room)
        .filter((meeting) => meeting.parenthesized)
        .reduce((sum, meeting) => sum + meeting.periods.length, 0);
      expect(actual, JSON.stringify({ time, room })).toBe(expected);
    }
  });
});
