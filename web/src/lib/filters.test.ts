import { describe, expect, it } from 'vitest';
import { buildSlotIndex } from './conflicts';
import {
  activeFilters,
  applyFilters,
  buildFacets,
  DEFAULT_FILTERS,
  matchesFilters,
  NONE,
  type ClientFilters,
  type FilterContext,
} from './filters';
import { makeCourse, meeting } from './testing';

const ctx: FilterContext = { slotIndex: new Map(), applyCategory: true };
/** No filtering at all. */
const OPEN: ClientFilters = { ...DEFAULT_FILTERS, exchangeOnly: false, categories: [], hideCancelled: false };
const only = (patch: Partial<ClientFilters>): ClientFilters => ({ ...OPEN, ...patch });

describe('defaults', () => {
  it('are: exchange-eligible only, Graduate Programs, cancelled hidden', () => {
    expect(DEFAULT_FILTERS.exchangeOnly).toBe(true);
    expect(DEFAULT_FILTERS.categories).toEqual(['s3']);
    expect(DEFAULT_FILTERS.hideCancelled).toBe(true);
    expect(DEFAULT_FILTERS.excludedDays).toEqual([]);
  });

  it('keep an eligible graduate course and drop the others', () => {
    const keep = makeCourse();
    const courses = [
      keep,
      makeCourse({ exchangeEligible: false }),
      makeCourse({ category: 's1' }),
      makeCourse({ cancelled: true }),
    ];
    expect(applyFilters(courses, DEFAULT_FILTERS, ctx)).toEqual([keep]);
  });
});

describe('exchange-eligible filter', () => {
  const eligible = makeCourse({ exchangeEligible: true });
  const closed = makeCourse({ exchangeEligible: false });
  it('hides courses not open to exchange students when on', () => {
    expect(applyFilters([eligible, closed], only({ exchangeOnly: true }), ctx)).toEqual([eligible]);
  });
  it('shows everything when off', () => {
    expect(applyFilters([eligible, closed], only({ exchangeOnly: false }), ctx)).toEqual([eligible, closed]);
  });
});

describe('excluded days (blacklist)', () => {
  const monWed = makeCourse({ meetings: [meeting(0, [1, 2]), meeting(2, [3])] });
  const tue = makeCourse({ meetings: [meeting(1, [4, 5, 6])] });
  const friLab = makeCourse({ meetings: [meeting(1, [1]), meeting(4, [7, 8], null, true)] });
  const unscheduled = makeCourse({ meetings: [], timeText: '' });
  const all = [monWed, tue, friLab, unscheduled];

  it('hides a course if ANY of its meetings falls on an excluded day', () => {
    expect(applyFilters(all, only({ excludedDays: [2] }), ctx)).toEqual([tue, friLab, unscheduled]);
    expect(applyFilters(all, only({ excludedDays: [0] }), ctx)).toEqual([tue, friLab, unscheduled]);
  });

  it('counts secondary (parenthesised) sessions too', () => {
    expect(applyFilters(all, only({ excludedDays: [4] }), ctx)).toEqual([monWed, tue, unscheduled]);
  });

  it('combines several excluded days', () => {
    expect(applyFilters(all, only({ excludedDays: [0, 1] }), ctx)).toEqual([unscheduled]);
  });

  it('keeps courses without meetings unless "hide unscheduled" is on', () => {
    expect(applyFilters(all, only({ excludedDays: [0, 1, 2, 3, 4, 5, 6] }), ctx)).toEqual([unscheduled]);
    expect(applyFilters(all, only({ hideUnscheduled: true }), ctx)).toEqual([monWed, tue, friLab]);
  });
});

describe('category filter', () => {
  const ug = makeCourse({ category: 's1' });
  const grad = makeCourse({ category: 's3' });
  it('filters by category code; empty selection means all', () => {
    expect(applyFilters([ug, grad], only({ categories: ['s3'] }), ctx)).toEqual([grad]);
    expect(applyFilters([ug, grad], only({ categories: ['s1', 's3'] }), ctx)).toEqual([ug, grad]);
    expect(applyFilters([ug, grad], only({ categories: [] }), ctx)).toEqual([ug, grad]);
  });
  it('is ignored when the context says the search already fixes the category (browse mode)', () => {
    expect(applyFilters([ug, grad], only({ categories: ['s3'] }), { ...ctx, applyCategory: false })).toEqual([ug, grad]);
  });
});

describe('text filter', () => {
  const a = makeCourse({ code: 'ISF6148', name: 'Digital Trade & Economy', professor: 'PARK JIN', notes: 'UIC students Only' });
  const b = makeCourse({
    code: 'CLC3101',
    name: 'THE BRITISH INVASION',
    subtitle: '(Rock and Roll)',
    professor: 'LEE JI HOON',
    department: 'Underwood International College',
    listings: [{ departmentCode: '1', department: 'Comparative Literature', courseType: 'ME', grade: '3' }],
  });
  const find = (text: string) => applyFilters([a, b], only({ text }), ctx);

  it('searches name, code, professor, department, notes and subtitle, case-insensitively', () => {
    expect(find('british')).toEqual([b]);
    expect(find('isf6148')).toEqual([a]);
    expect(find('lee ji')).toEqual([b]);
    expect(find('underwood')).toEqual([b]);
    expect(find('comparative literature')).toEqual([b]);
    expect(find('uic students')).toEqual([a]);
    expect(find('rock and roll')).toEqual([b]);
  });
  it('requires every word to match and ignores surrounding whitespace', () => {
    expect(find('  digital   park ')).toEqual([a]);
    expect(find('digital lee')).toEqual([]);
    expect(find('   ')).toEqual([a, b]);
  });
});

describe('facet filters', () => {
  it('english lectures only', () => {
    const en = makeCourse({ language: 'English' });
    const ko = makeCourse({ language: null });
    expect(applyFilters([en, ko], only({ englishOnly: true }), ctx)).toEqual([en]);
  });

  it('campus, credits, delivery and language (null values use the NONE key)', () => {
    const sinchon = makeCourse({ campus: 'Sinchon Campus', credits: 3, delivery: 'Offline', language: 'English' });
    const songdo = makeCourse({ campus: 'International Campus', credits: 1, delivery: null, language: null });
    const both = [sinchon, songdo];
    expect(applyFilters(both, only({ campuses: ['International Campus'] }), ctx)).toEqual([songdo]);
    expect(applyFilters(both, only({ credits: [3] }), ctx)).toEqual([sinchon]);
    expect(applyFilters(both, only({ credits: [1, 3] }), ctx)).toEqual(both);
    expect(applyFilters(both, only({ deliveries: [NONE] }), ctx)).toEqual([songdo]);
    expect(applyFilters(both, only({ deliveries: ['Offline'] }), ctx)).toEqual([sinchon]);
    expect(applyFilters(both, only({ languages: [NONE] }), ctx)).toEqual([songdo]);
  });

  it('department and course type match any listing of the course', () => {
    const cross = makeCourse({
      department: 'Economics',
      courseType: 'Major Elective',
      listings: [
        { departmentCode: '1', department: 'Economics', courseType: 'Major Elective', grade: '3' },
        { departmentCode: '2', department: 'Study Abroad Course Graduate', courseType: 'Electives', grade: '0' },
      ],
    });
    const other = makeCourse({ department: 'Physics', courseType: 'Major Requisite', listings: [] });
    expect(applyFilters([cross, other], only({ departments: ['Study Abroad Course Graduate'] }), ctx)).toEqual([cross]);
    expect(applyFilters([cross, other], only({ courseTypes: ['Electives'] }), ctx)).toEqual([cross]);
    expect(applyFilters([cross, other], only({ courseTypes: ['Major Requisite'] }), ctx)).toEqual([other]);
  });

  it('hide cancelled', () => {
    const ok = makeCourse();
    const gone = makeCourse({ cancelled: true });
    expect(applyFilters([ok, gone], only({ hideCancelled: true }), ctx)).toEqual([ok]);
    expect(applyFilters([ok, gone], only({ hideCancelled: false }), ctx)).toEqual([ok, gone]);
  });

  it('hide courses that clash with the calendar — but never the calendar courses themselves', () => {
    const inCalendar = makeCourse({ meetings: [meeting(1, [1, 2, 3])] });
    const clashing = makeCourse({ meetings: [meeting(1, [3, 4])] });
    const free = makeCourse({ meetings: [meeting(3, [3, 4])] });
    const withCal: FilterContext = { slotIndex: buildSlotIndex([inCalendar]), applyCategory: true };
    expect(applyFilters([inCalendar, clashing, free], only({ hideClashing: true }), withCal)).toEqual([inCalendar, free]);
    expect(matchesFilters(clashing, only({ hideClashing: false }), withCal)).toBe(true);
  });
});

describe('activeFilters', () => {
  it('lists what is filtering, with a patch that clears each one', () => {
    const list = activeFilters({ ...DEFAULT_FILTERS, excludedDays: [4, 0], text: ' korea ' }, ctx, [
      { code: 's3', name: 'Graduate Programs' },
    ]);
    expect(list.map((f) => f.label)).toEqual([
      'Text: “korea”',
      'Exchange-eligible only',
      'Category: Graduate Programs',
      'Not on Mon, Fri',
      'Cancelled hidden',
    ]);
    expect(list.find((f) => f.key === 'excludedDays')?.clear).toEqual({ excludedDays: [] });
  });
  it('omits the category in browse mode and is empty when nothing filters', () => {
    expect(activeFilters(DEFAULT_FILTERS, { ...ctx, applyCategory: false }).map((f) => f.key)).toEqual([
      'exchangeOnly',
      'hideCancelled',
    ]);
    expect(activeFilters(OPEN, ctx)).toEqual([]);
  });
});

describe('buildFacets', () => {
  it('counts distinct values, keeps category order from the API and sorts "not specified" last', () => {
    const facets = buildFacets(
      [
        makeCourse({ category: 's1', delivery: null, credits: 3 }),
        makeCourse({ category: 's3', delivery: 'Offline', credits: 1 }),
        makeCourse({ category: 's3', delivery: 'Offline', credits: 3 }),
      ],
      [
        { code: 's1', name: 'Undergraduate Programs' },
        { code: 's3', name: 'Graduate Programs' },
        { code: 's7', name: 'Medicine' },
      ],
    );
    expect(facets.categories).toEqual([
      { value: 's1', label: 'Undergraduate Programs', count: 1 },
      { value: 's3', label: 'Graduate Programs', count: 2 },
      { value: 's7', label: 'Medicine', count: 0 },
    ]);
    expect(facets.deliveries.map((d) => [d.value, d.count])).toEqual([
      ['Offline', 2],
      [NONE, 1],
    ]);
    expect(facets.credits.map((c) => [c.value, c.count])).toEqual([
      [1, 1],
      [3, 2],
    ]);
  });
});
