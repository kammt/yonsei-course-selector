import { Database, RotateCw, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { canSubmitBrowse, canSubmitKeyword, keywordProblem, MIN_KEYWORD_LENGTH } from '../lib/query';
import { useApi } from '../lib/useApi';
import { selectTerm, useApp } from '../store/app';
import type { CategoriesResponse, CodeItem, CollegesResponse, DepartmentsResponse, SearchMode } from '../types';
import { Button, cx, Select, Spinner, TextField } from './ui';

const MODES: { value: SearchMode; label: string; hint: string }[] = [
  { value: 'english', label: 'English lectures', hint: 'Every lecture taught in English this term, all categories' },
  { value: 'browse', label: 'Browse', hint: 'Browse by category, college and department' },
  { value: 'keyword', label: 'Keyword', hint: 'Search by course code, title, professor, …' },
  { value: 'online', label: 'Online lectures', hint: 'Every online lecture this term' },
];

function ModeSwitch() {
  const mode = useApp((s) => s.mode);
  const setMode = useApp((s) => s.setMode);
  return (
    <div role="radiogroup" aria-label="Data source" className="flex max-w-full items-center overflow-x-auto rounded-lg bg-sunken p-0.5">
      {MODES.map((m) => (
        <button
          key={m.value}
          type="button"
          role="radio"
          aria-checked={mode === m.value}
          title={m.hint}
          data-testid={`mode-${m.value}`}
          onClick={() => setMode(m.value)}
          className={cx(
            'h-7 rounded-md px-3 text-[13px] whitespace-nowrap transition-colors',
            mode === m.value ? 'bg-surface font-medium text-primary-ink shadow-sm ring-1 ring-line' : 'text-muted hover:text-fg',
          )}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

const TIME_FORMAT = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const DATE_TIME_FORMAT = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function formatFetchedAt(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toDateString() === now.toDateString() ? TIME_FORMAT.format(date) : DATE_TIME_FORMAT.format(date);
}

/** Fetched-at time, cache hint and the Refresh action — or the progress while loading. */
function LoadStatus() {
  const results = useApp((s) => s.results);
  const reload = useApp((s) => s.reload);
  if (results.status === 'idle') return null;

  if (results.status === 'loading') {
    const p = results.progress;
    return (
      <div className="flex min-w-0 items-center gap-2 text-[13px] text-muted" role="status" data-testid="load-status">
        <Spinner className="shrink-0 text-primary-ink" />
        <span className="truncate">
          Loading from Yonsei…
          {p && p.total > 1 && (
            <span className="tnum">
              {' '}
              {p.completed}/{p.total}
            </span>
          )}
          {p?.label && <span className="text-subtle"> · {p.label}</span>}
        </span>
      </div>
    );
  }

  const fetched = results.fetchedAt ? formatFetchedAt(results.fetchedAt) : '';
  return (
    <div className="flex min-w-0 items-center gap-2 text-[13px] text-muted" data-testid="load-status">
      {results.status === 'done' && fetched && (
        <span className="truncate" title={results.fetchedAt ? new Date(results.fetchedAt).toLocaleString() : undefined}>
          Fetched <span className="tnum">{fetched}</span>
          {results.fromCache && (
            <span
              data-testid="from-cache"
              className="ml-1.5 inline-flex items-center gap-1 text-subtle"
              title="Served from the local server's cache. Use Refresh to ask Yonsei again."
            >
              <Database aria-hidden className="size-3" />
              from cache
            </span>
          )}
          {results.upstreamRequests > 1 && (
            <span className="tnum text-subtle" title="Requests to Yonsei it took to collect these results">
              {' '}
              · {results.upstreamRequests} requests
            </span>
          )}
        </span>
      )}
      <Button
        size="sm"
        variant="ghost"
        icon={<RotateCw aria-hidden className="size-3.5" />}
        onClick={() => reload({ refresh: true })}
        title="Fetch fresh data from Yonsei (bypasses the cache)"
        data-testid="refresh"
      >
        Refresh
      </Button>
    </div>
  );
}

function ProgressBar() {
  const status = useApp((s) => s.results.status);
  const progress = useApp((s) => s.results.progress);
  if (status !== 'loading') return null;
  const determinate = progress && progress.total > 1;
  const ratio = determinate ? Math.min(1, progress.completed / progress.total) : 0;
  return (
    <div
      role="progressbar"
      aria-label="Loading courses"
      aria-valuemin={0}
      aria-valuemax={determinate ? progress.total : undefined}
      aria-valuenow={determinate ? progress.completed : undefined}
      className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden bg-primary-soft"
    >
      {determinate ? (
        <div className="h-full bg-primary transition-[width] duration-200" style={{ width: `${Math.max(4, ratio * 100)}%` }} />
      ) : (
        <div className="progress-indeterminate h-full w-2/5 bg-primary" />
      )}
    </div>
  );
}

function options(items: CodeItem[] | undefined): ReactNode {
  return items?.map((item) => (
    <option key={item.code} value={item.code}>
      {item.name}
    </option>
  ));
}

/** "%" / "*"-style lists from Yonsei start with their own "all" entry; map it to "". */
function withAll(items: CodeItem[] | undefined, allLabel: string): CodeItem[] {
  const rest = (items ?? []).filter((i) => i.code !== '%' && i.code !== '');
  return [{ code: '', name: allLabel }, ...rest];
}

function BrowseForm() {
  const term = useApp(selectTerm);
  const meta = useApp((s) => s.meta);
  const browse = useApp((s) => s.browse);
  const setBrowse = useApp((s) => s.setBrowse);
  const submit = useApp((s) => s.submitSearch);
  const loading = useApp((s) => s.results.status === 'loading');

  const categories = useApi<CategoriesResponse>(term ? '/api/categories' : null, term ?? undefined);
  const colleges = useApi<CollegesResponse>(term && browse.category ? '/api/colleges' : null, {
    ...term,
    category: browse.category,
  });
  const departments = useApi<DepartmentsResponse>(term && browse.category && browse.college ? '/api/departments' : null, {
    ...term,
    category: browse.category,
    college: browse.college,
  });
  const ready = canSubmitBrowse(browse);
  const listError = categories.error ?? colleges.error ?? departments.error;

  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) submit();
      }}
    >
      <div className="grid grid-cols-2 items-end gap-x-2 gap-y-2 min-[700px]:grid-cols-4 min-[1900px]:grid-cols-[1.2fr_1.2fr_1.4fr_0.8fr_0.8fr_1fr_1.2fr_auto]">
        <Select
          label="Category (required)"
          value={browse.category}
          required
          data-testid="browse-category"
          onChange={(e) => setBrowse({ category: e.target.value, college: '', department: '' })}
        >
          <option value="">{categories.loading ? 'Loading…' : 'Choose a category…'}</option>
          {options(categories.data?.categories)}
        </Select>
        <Select
          label="College"
          value={browse.college}
          disabled={!browse.category}
          data-testid="browse-college"
          onChange={(e) => setBrowse({ college: e.target.value, department: '' })}
        >
          <option value="">{colleges.loading ? 'Loading…' : 'All colleges'}</option>
          {options(colleges.data?.colleges)}
        </Select>
        <Select
          label="Department"
          value={browse.department}
          disabled={!browse.college}
          data-testid="browse-department"
          onChange={(e) => setBrowse({ department: e.target.value })}
        >
          <option value="">{departments.loading ? 'Loading…' : 'All departments'}</option>
          {options(departments.data?.departments)}
        </Select>
        <Select label="Grade" value={browse.grade} onChange={(e) => setBrowse({ grade: e.target.value })}>
          {options(withAll(meta?.grades, 'All grades'))}
        </Select>
        <Select label="Credits" value={browse.credits} onChange={(e) => setBrowse({ credits: e.target.value })}>
          {options(withAll(meta?.credits, 'All credits'))}
        </Select>
        <Select label="Campus" value={browse.campus} onChange={(e) => setBrowse({ campus: e.target.value })}>
          {options(withAll(meta?.campuses, 'All campuses'))}
        </Select>
        <TextField label="Total search" value={browse.totalSearch} onChange={(v) => setBrowse({ totalSearch: v })} placeholder="Any text…" />
        <Button
          type="submit"
          variant="primary"
          disabled={!ready || loading}
          icon={<Search aria-hidden className="size-3.5" />}
          data-testid="browse-search"
          title={ready ? undefined : 'Choose a category first'}
        >
          Search
        </Button>
      </div>
      {listError && (
        <p role="alert" className="text-xs text-danger">
          Could not load the list of options: {listError}{' '}
          <button
            type="button"
            className="font-medium underline underline-offset-2"
            onClick={() => (categories.error ? categories.retry() : colleges.error ? colleges.retry() : departments.retry())}
          >
            Retry
          </button>
        </p>
      )}
    </form>
  );
}

function KeywordForm() {
  const meta = useApp((s) => s.meta);
  const keyword = useApp((s) => s.keyword);
  const setKeyword = useApp((s) => s.setKeyword);
  const submit = useApp((s) => s.submitSearch);
  const loading = useApp((s) => s.results.status === 'loading');
  const ready = canSubmitKeyword(keyword);
  const problem = keywordProblem(keyword);
  const types = meta?.keywordTypes ?? [];
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) submit();
      }}
    >
      <Select
        label="Search in"
        className="w-44"
        value={keyword.keywordType}
        data-testid="keyword-type"
        onChange={(e) => setKeyword({ keywordType: e.target.value })}
      >
        {!types.some((t) => t.code === keyword.keywordType) && <option value={keyword.keywordType}>…</option>}
        {options(types)}
      </Select>
      <TextField
        label="Keyword"
        className="w-72 max-w-full flex-1 sm:flex-none"
        value={keyword.keyword}
        onChange={(v) => setKeyword({ keyword: v })}
        placeholder={`At least ${MIN_KEYWORD_LENGTH} characters`}
        invalid={problem !== null}
        hint={`Enter at least ${MIN_KEYWORD_LENGTH} characters`}
      />
      <Button type="submit" variant="primary" disabled={!ready || loading} icon={<Search aria-hidden className="size-3.5" />} data-testid="keyword-search">
        Search
      </Button>
      {problem && (
        <span role="alert" className="pb-1.5 text-xs text-danger">
          {problem}
        </span>
      )}
    </form>
  );
}

/** Data source: mode switch, the mode's search form and the load status. */
export function SourceBar() {
  const mode = useApp((s) => s.mode);
  return (
    <section aria-label="Data source" className="relative flex flex-col gap-2.5 border-b border-line bg-surface px-4 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <ModeSwitch />
        <LoadStatus />
      </div>
      {mode === 'browse' && <BrowseForm />}
      {mode === 'keyword' && <KeywordForm />}
      <ProgressBar />
    </section>
  );
}
