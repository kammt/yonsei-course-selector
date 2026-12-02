import { describe, expect, it } from 'vitest';
import { DEFAULT_COLUMN_VISIBILITY } from './columns';
import { DEFAULT_FILTERS } from './filters';
import { addToCalendar, emptyPlan, saveCourse } from './plan';
import {
  buildBackup,
  defaultState,
  loadState,
  parseBackup,
  parseState,
  sanitizeCourse,
  saveState,
  serializeState,
  STORAGE_KEY,
  type PersistedState,
} from './storage';
import { makeCourse } from './testing';

function populated(): PersistedState {
  const a = makeCourse();
  const b = makeCourse();
  return {
    ...defaultState(),
    theme: 'dark',
    term: { year: '2026', semester: '20' },
    mode: 'browse',
    browse: { category: 's3', college: 's3201', department: '', grade: '', credits: '3', campus: 'S', totalSearch: 'korea' },
    keyword: { keywordType: '3', keyword: 'kim' },
    submitted: { browse: { category: 's3', college: '', department: '', grade: '', credits: '', campus: '', totalSearch: '' }, keyword: null },
    filters: { ...DEFAULT_FILTERS, exchangeOnly: false, excludedDays: [0, 4], text: 'history', credits: [3] },
    columns: { ...DEFAULT_COLUMN_VISIBILITY, room: false, notes: true },
    sort: [{ id: 'name', desc: true }],
    plans: { '2026-20': saveCourse(addToCalendar(emptyPlan(), a), b) },
  };
}

describe('sanitizeCourse', () => {
  it('keeps the id of a file uploaded with the syllabus; courses stored before the field existed have none', () => {
    const withFile = makeCourse({ syllabusFileId: '9cb8fbe11be6469b9121f65a440f0946' });
    expect(sanitizeCourse(JSON.parse(JSON.stringify(withFile)))).toEqual(withFile);
    const { syllabusFileId: _dropped, ...older } = withFile;
    expect(sanitizeCourse(older)?.syllabusFileId).toBeNull();
    expect(sanitizeCourse({ ...older, syllabusFileId: 42 })?.syllabusFileId).toBeNull();
  });
});

describe('parseState', () => {
  it('round-trips a full state', () => {
    const state = populated();
    expect(parseState(serializeState(state))).toEqual(state);
  });

  it.each([
    ['nothing stored', null],
    ['empty string', ''],
    ['truncated JSON', '{"version":1,"plans":{"2026-20":{"saved":[{"id":'],
    ['not JSON', 'hello'],
    ['a JSON string', '"x"'],
    ['an array', '[1,2,3]'],
    ['null', 'null'],
    ['a number', '42'],
  ])('falls back to the defaults for %s', (_name, raw) => {
    expect(parseState(raw)).toEqual(defaultState());
  });

  it('replaces only the invalid fields', () => {
    const state = populated();
    const raw = JSON.stringify({
      ...state,
      theme: 'neon',
      mode: 'everything',
      term: { year: 2026 },
      filters: { ...state.filters, excludedDays: [0, 9, 'x', 4, 4], exchangeOnly: 'yes', credits: ['3', 3] },
      columns: { room: 'no', notes: true, bogus: true },
      sort: [{ id: 'bogus', desc: false }, { id: 'credits' }, 'x'],
    });
    const parsed = parseState(raw);
    expect(parsed.theme).toBe('system');
    expect(parsed.mode).toBe('english');
    expect(parsed.term).toBeNull();
    expect(parsed.filters.excludedDays).toEqual([0, 4]);
    expect(parsed.filters.exchangeOnly).toBe(true);
    expect(parsed.filters.credits).toEqual([3]);
    expect(parsed.filters.text).toBe('history');
    expect(parsed.columns).toEqual({ ...DEFAULT_COLUMN_VISIBILITY, notes: true });
    expect(parsed.sort).toEqual([{ id: 'credits', desc: false }]);
    expect(parsed.plans).toEqual(state.plans);
  });

  it('drops broken courses but keeps the good ones, and never leaves dangling calendar ids', () => {
    const good = makeCourse();
    const raw = JSON.stringify({
      version: 1,
      plans: {
        '2026-20': {
          saved: [good, { id: 'x' }, null, 'course', { ...makeCourse(), meetings: 'soon' }, good],
          calendar: [good.id, 'ghost', 7],
          colors: { [good.id]: 99, ghost: 1 },
        },
        'not a term': { saved: [good], calendar: [] },
        '2026-10': { saved: [], calendar: [] },
        '2025-20': 'nope',
      },
    });
    const { plans } = parseState(raw);
    expect(Object.keys(plans)).toEqual(['2026-20']);
    const plan = plans['2026-20'];
    expect(plan.saved).toHaveLength(2);
    expect(plan.saved[0]).toEqual(good);
    expect(plan.saved[1].meetings).toEqual([]);
    expect(plan.calendar).toEqual([good.id]);
    expect(plan.colors).toEqual({ [good.id]: 0 });
  });

  it('fills in missing optional course fields', () => {
    const raw = JSON.stringify({
      version: 1,
      plans: { '2026-20': { saved: [{ id: '2026-20-ABC1000-01-00', year: '2026', semester: '20', code: 'ABC1000', name: 'Minimal' }], calendar: [] } },
    });
    const course = parseState(raw).plans['2026-20'].saved[0];
    expect(course).toMatchObject({
      fullCode: 'ABC1000-01-00',
      credits: 0,
      meetings: [],
      listings: [],
      exchangeEligible: false,
      professor: null,
      changed: { time: false, room: false, professor: false },
    });
  });

  it('keeps only the saved plans from an unknown (older/newer) version', () => {
    const state = populated();
    const parsed = parseState(JSON.stringify({ ...state, version: 0 }));
    expect(parsed).toEqual({ ...defaultState(), plans: state.plans });
    expect(parseState(JSON.stringify({ ...state, version: 7 })).theme).toBe('system');
  });

  it('forgets submitted searches that could not be run', () => {
    const raw = JSON.stringify({
      ...populated(),
      submitted: { browse: { category: '' }, keyword: { keywordType: '2', keyword: 'a' } },
    });
    expect(parseState(raw).submitted).toEqual({ browse: null, keyword: null });
  });
});

describe('loadState / saveState', () => {
  it('reads and writes the versioned key', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const state = populated();
    saveState(state, storage);
    expect([...store.keys()]).toEqual([STORAGE_KEY]);
    expect(loadState(storage)).toEqual(state);
  });

  it('survives a storage that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(loadState(broken)).toEqual(defaultState());
    expect(() => saveState(defaultState(), broken)).not.toThrow();
  });
});

describe('plan backup', () => {
  it('round-trips through JSON', () => {
    const { plans } = populated();
    const text = JSON.stringify(buildBackup(plans, new Date('2026-12-01T10:00:00Z')));
    expect(JSON.parse(text).exportedAt).toBe('2026-12-01T10:00:00.000Z');
    expect(parseBackup(text)).toEqual(plans);
  });

  it('rejects files that are not a backup', () => {
    expect(() => parseBackup('nope')).toThrow(/not valid JSON/);
    expect(() => parseBackup('{"plans":{}}')).toThrow(/not a Yonsei Course Planner backup/);
    expect(() => parseBackup(JSON.stringify(buildBackup({})))).toThrow(/no saved courses/);
  });
});
