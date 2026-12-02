// Test helpers (also used by nothing else — keep free of runtime dependencies).
import type { Course, Meeting, Weekday } from '../types';

export function meeting(day: Weekday, periods: number[], room: string | null = null, parenthesized = false): Meeting {
  return {
    day,
    periods,
    start: (8 + periods[0]) * 60,
    end: (8 + periods[periods.length - 1]) * 60 + 50,
    room,
    parenthesized,
  };
}

let counter = 0;

export function makeCourse(overrides: Partial<Course> = {}): Course {
  counter += 1;
  const code = overrides.code ?? `TST${String(1000 + counter)}`;
  const year = overrides.year ?? '2026';
  const semester = overrides.semester ?? '20';
  const section = overrides.section ?? '01';
  const lab = overrides.lab ?? '00';
  const department = overrides.department ?? 'Graduate School Test Department';
  return {
    id: `${year}-${semester}-${code}-${section}-${lab}`,
    year,
    semester,
    termName: '2026-2nd Semester',
    sysinst: 'G',
    category: 's3',
    code,
    section,
    lab,
    fullCode: `${code}-${section}-${lab}`,
    name: `Course ${code}`,
    subtitle: null,
    department,
    departmentCode: '9000',
    courseType: 'Major Elective',
    grade: '0',
    listings: [{ departmentCode: '9000', department, courseType: overrides.courseType ?? 'Major Elective', grade: '0' }],
    campus: 'Sinchon Campus',
    credits: 3,
    hours: 3,
    professor: 'KIM TEST',
    timeText: 'Mon1,2',
    roomText: 'NMH101',
    meetings: [meeting(0, [1, 2], 'NMH101')],
    notes: null,
    language: 'English',
    exchangeEligible: true,
    evaluation: 'Absolute evaluation',
    delivery: 'Offline',
    session: 'Semester',
    cancelled: false,
    equivalentCode: null,
    changed: { time: false, room: false, professor: false },
    syllabusFileId: null,
    ...overrides,
  };
}
