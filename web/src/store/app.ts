import { create } from 'zustand';
import { describeError, getCached, streamCourses } from '../api/client';
import type { SortEntry } from '../lib/columns';
import { DEFAULT_COLUMN_VISIBILITY } from '../lib/columns';
import { mergeCourses } from '../lib/courses';
import { DEFAULT_FILTERS, type ClientFilters } from '../lib/filters';
import {
  addToCalendar,
  emptyPlan,
  mergePlans,
  planKeyOf,
  removeFromCalendar,
  toggleCalendar,
  toggleSaved,
  unsaveCourse,
  updatePlans,
  type Plans,
  type TermPlan,
} from '../lib/plan';
import { buildQuery } from '../lib/query';
import {
  loadState,
  saveState,
  STORAGE_VERSION,
  type BrowseParams,
  type KeywordParams,
  type PersistedState,
  type ThemeSetting,
} from '../lib/storage';
import { termKey } from '../lib/terms';
import type {
  CategoriesResponse,
  CodeItem,
  Course,
  CourseQuery,
  CourseStreamProgress,
  MetaResponse,
  SearchMode,
  Term,
} from '../types';

export interface ResultsState {
  /** idle = the current mode needs a search that has not been submitted yet. */
  status: 'idle' | 'loading' | 'done' | 'error';
  query: CourseQuery | null;
  courses: Course[];
  progress: CourseStreamProgress | null;
  truncated: boolean;
  /** Parts of a fan-out search that stayed capped (empty: the whole search, or none). */
  truncatedIn: string[];
  fetchedAt: string | null;
  fromCache: boolean;
  upstreamRequests: number;
  error: string | null;
}

const EMPTY_RESULTS: ResultsState = {
  status: 'idle',
  query: null,
  courses: [],
  progress: null,
  truncated: false,
  truncatedIn: [],
  fetchedAt: null,
  fromCache: false,
  upstreamRequests: 0,
  error: null,
};

type Persisted = Omit<PersistedState, 'version'>;

export interface AppState extends Persisted {
  meta: MetaResponse | null;
  metaStatus: 'loading' | 'ready' | 'error';
  metaError: string | null;
  /** Categories of the selected term (names for the category filter and the browse form). */
  categories: CodeItem[];
  results: ResultsState;
  /** Course shown in the detail view. */
  detail: Course | null;
  /** Table row under the pointer (previewed on the calendar). */
  hover: Course | null;
  /** Plan slide-over on narrow screens. */
  planOpen: boolean;

  init: () => Promise<void>;
  setTheme: (theme: ThemeSetting) => void;
  setTerm: (term: Term) => void;
  setMode: (mode: SearchMode) => void;
  setBrowse: (patch: Partial<BrowseParams>) => void;
  setKeyword: (patch: Partial<KeywordParams>) => void;
  /** Submit the browse / keyword form of the current mode. */
  submitSearch: () => void;
  reload: (options?: { refresh?: boolean }) => void;
  setFilters: (patch: Partial<ClientFilters>) => void;
  resetFilters: () => void;
  setColumns: (columns: Record<string, boolean>) => void;
  resetColumns: () => void;
  setSort: (sort: SortEntry[]) => void;
  toggleSaved: (course: Course) => void;
  toggleCalendar: (course: Course) => void;
  addToCalendar: (course: Course) => void;
  removeFromCalendar: (course: Course) => void;
  unsave: (course: Course) => void;
  importPlans: (plans: Plans) => void;
  openDetail: (course: Course | null) => void;
  setHover: (course: Course | null) => void;
  setPlanOpen: (open: boolean) => void;
}

const PERSISTED_KEYS = [
  'theme',
  'term',
  'mode',
  'browse',
  'keyword',
  'submitted',
  'filters',
  'columns',
  'sort',
  'plans',
] as const satisfies readonly (keyof Persisted)[];

/** The selected term, falling back to Yonsei's default until the user picks one. */
export const selectTerm = (s: Pick<AppState, 'term' | 'meta'>): Term | null => s.term ?? s.meta?.defaultTerm ?? null;

const EMPTY_PLAN: TermPlan = Object.freeze(emptyPlan()) as TermPlan;

/** Plan of the selected term (a stable empty plan if there is none). */
export const selectPlan = (s: Pick<AppState, 'term' | 'meta' | 'plans'>): TermPlan => {
  const term = selectTerm(s);
  return (term && s.plans[termKey(term)]) || EMPTY_PLAN;
};

export function resolveTheme(theme: ThemeSetting): 'light' | 'dark' {
  if (theme !== 'system') return theme;
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(theme: ThemeSetting) {
  if (typeof document !== 'undefined') document.documentElement.dataset.theme = resolveTheme(theme);
}

let activeLoad: AbortController | null = null;

export const useApp = create<AppState>()((set, get) => {
  const { version: _version, ...persisted } = loadState();

  const loadCategories = async () => {
    const term = selectTerm(get());
    if (!term) return;
    try {
      const data = await getCached<CategoriesResponse>('/api/categories', term);
      const current = selectTerm(get());
      if (current && termKey(current) === termKey(term)) set({ categories: data.categories ?? [] });
    } catch {
      // The category filter falls back to showing codes; the browse form shows its own error.
    }
  };

  const editPlan = (course: Course, update: (plan: TermPlan) => TermPlan) =>
    set((s) => ({ plans: updatePlans(s.plans, planKeyOf(course), update) }));

  return {
    ...persisted,
    meta: null,
    metaStatus: 'loading',
    metaError: null,
    categories: [],
    results: EMPTY_RESULTS,
    detail: null,
    hover: null,
    planOpen: false,

    init: async () => {
      set({ metaStatus: 'loading', metaError: null });
      // A stored term lets the search start without waiting for /api/meta.
      if (get().term) {
        get().reload();
        void loadCategories();
      }
      try {
        const meta = await getCached<MetaResponse>('/api/meta');
        const hadTerm = selectTerm(get()) !== null;
        set({ meta, metaStatus: 'ready' });
        if (!hadTerm) {
          get().reload();
          void loadCategories();
        }
      } catch (error) {
        set({ metaStatus: 'error', metaError: describeError(error) });
      }
    },

    setTheme: (theme) => {
      applyTheme(theme);
      set({ theme });
    },

    setTerm: (term) => {
      const current = selectTerm(get());
      if (current && termKey(current) === termKey(term)) return;
      set({ term, categories: [], hover: null, detail: null });
      get().reload();
      void loadCategories();
    },

    setMode: (mode) => {
      if (get().mode === mode) return;
      set({ mode });
      get().reload();
    },

    setBrowse: (patch) => set((s) => ({ browse: { ...s.browse, ...patch } })),
    setKeyword: (patch) => set((s) => ({ keyword: { ...s.keyword, ...patch } })),

    submitSearch: () => {
      const s = get();
      if (s.mode === 'browse') set({ submitted: { ...s.submitted, browse: { ...s.browse } } });
      else if (s.mode === 'keyword') set({ submitted: { ...s.submitted, keyword: { ...s.keyword } } });
      get().reload();
    },

    reload: (options) => {
      const s = get();
      const term = selectTerm(s);
      activeLoad?.abort();
      activeLoad = null;
      if (!term) return;
      const query = buildQuery(s.mode, term, s.submitted);
      if (!query) {
        set({ results: EMPTY_RESULTS });
        return;
      }
      const controller = new AbortController();
      activeLoad = controller;
      const isCurrent = () => activeLoad === controller;
      set({ results: { ...EMPTY_RESULTS, status: 'loading', query } });

      streamCourses(
        options?.refresh ? { ...query, refresh: '1' } : query,
        {
          onProgress: (progress) => {
            if (isCurrent()) set((st) => ({ results: { ...st.results, progress } }));
          },
          onBatch: (batch) => {
            if (!isCurrent() || batch.length === 0) return;
            set((st) => {
              // A batch can carry a newer version of a course (more listings); keep an open detail view current.
              const detail = (st.detail && batch.find((c) => c?.id === st.detail?.id)) || st.detail;
              return { results: { ...st.results, courses: mergeCourses(st.results.courses, batch) }, detail };
            });
          },
          onDone: (done) => {
            if (!isCurrent()) return;
            set((st) => ({
              results: {
                ...st.results,
                status: 'done',
                progress: null,
                truncated: done.truncated === true,
                truncatedIn: Array.isArray(done.truncatedIn) ? done.truncatedIn : [],
                fetchedAt: done.fetchedAt ?? null,
                fromCache: done.fromCache === true,
                upstreamRequests: done.upstreamRequests ?? 0,
              },
            }));
          },
        },
        controller.signal,
      ).catch((error: unknown) => {
        if (!isCurrent() || controller.signal.aborted) return;
        set((st) => ({ results: { ...st.results, status: 'error', progress: null, error: describeError(error) } }));
      });
    },

    setFilters: (patch) => set((s) => ({ filters: { ...s.filters, ...patch } })),
    resetFilters: () => set({ filters: { ...DEFAULT_FILTERS } }),
    setColumns: (columns) => set({ columns }),
    resetColumns: () => set({ columns: { ...DEFAULT_COLUMN_VISIBILITY } }),
    setSort: (sort) => set({ sort }),

    toggleSaved: (course) => editPlan(course, (p) => toggleSaved(p, course)),
    toggleCalendar: (course) => editPlan(course, (p) => toggleCalendar(p, course)),
    addToCalendar: (course) => editPlan(course, (p) => addToCalendar(p, course)),
    removeFromCalendar: (course) => editPlan(course, (p) => removeFromCalendar(p, course.id)),
    unsave: (course) => editPlan(course, (p) => unsaveCourse(p, course.id)),
    importPlans: (plans) => set((s) => ({ plans: mergePlans(s.plans, plans) })),

    // Opening a course from the plan slide-over (narrow screens) closes the slide-over.
    openDetail: (detail) => set(detail ? { detail, planOpen: false } : { detail }),
    setHover: (hover) => {
      if (get().hover?.id !== hover?.id) set({ hover });
    },
    setPlanOpen: (planOpen) => set({ planOpen }),
  };
});

// ───────────── Persistence: write through to localStorage whenever a persisted slice changes ─────────────
useApp.subscribe((state, previous) => {
  if (PERSISTED_KEYS.every((key) => state[key] === previous[key])) return;
  const snapshot = { version: STORAGE_VERSION } as PersistedState;
  for (const key of PERSISTED_KEYS) (snapshot as unknown as Record<string, unknown>)[key] = state[key];
  saveState(snapshot);
});

// Follow the OS colour scheme while the theme is set to "system".
if (typeof window !== 'undefined' && window.matchMedia) {
  window
    .matchMedia('(prefers-color-scheme: dark)')
    .addEventListener('change', () => applyTheme(useApp.getState().theme));
  applyTheme(useApp.getState().theme);
}
