import { CircleAlert, Columns3, FilterX, Info, RotateCw, SearchX, SlidersHorizontal, TriangleAlert, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { COLUMNS } from '../lib/columns';
import { activeFilters } from '../lib/filters';
import { previousTerms, termLabel } from '../lib/terms';
import { selectTerm, useApp } from '../store/app';
import { useFilteredCourses } from '../store/derived';
import type { SearchMode } from '../types';
import { ResultsTable, TableSkeleton } from './ResultsTable';
import { Button, cx, Popover, Spinner } from './ui';

/** A term with fewer English lectures than this is treated as "barely published". */
const SPARSE_TERM_THRESHOLD = 50;

function TermSwitches() {
  const term = useApp(selectTerm);
  const semesters = useApp((s) => s.meta?.semesters);
  const setTerm = useApp((s) => s.setTerm);
  if (!term) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {previousTerms(term).map((t) => (
        <Button key={`${t.year}-${t.semester}`} size="sm" variant="soft" data-testid={`switch-term-${t.year}-${t.semester}`} onClick={() => setTerm(t)}>
          {termLabel(t, semesters)}
        </Button>
      ))}
    </span>
  );
}

function Notice({ tone, icon, children, testId }: { tone: 'warn' | 'danger' | 'info'; icon: ReactNode; children: ReactNode; testId?: string }) {
  const tones = {
    warn: 'border-warn-line bg-warn-soft',
    danger: 'border-danger-line bg-danger-soft',
    info: 'border-line bg-primary-soft',
  };
  const iconTone = { warn: 'text-warn', danger: 'text-danger', info: 'text-primary-ink' };
  return (
    <div
      role={tone === 'info' ? 'status' : 'alert'}
      data-testid={testId}
      className={cx('flex items-start gap-2.5 border-b px-4 py-2 text-[13px] text-fg', tones[tone])}
    >
      <span className={cx('mt-0.5 shrink-0', iconTone[tone])}>{icon}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">{children}</div>
    </div>
  );
}

/** "A", "A and B", "A, B and 3 more". */
function nameList(names: string[], max = 3): string {
  const shown = names.length > max ? [...names.slice(0, max - 1), `${names.length - max + 1} more`] : names;
  return shown.length <= 1 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}

/** Yonsei answers a browse or keyword request with at most 200 rows; says what that means for this result. */
function TruncationNotice() {
  const truncatedIn = useApp((s) => s.results.truncatedIn);
  const mode = useApp((s) => s.results.query?.mode);
  const term = useApp(selectTerm);
  const semesters = useApp((s) => s.meta?.semesters);
  if (truncatedIn.length > 0) {
    // The server split the search and only these parts could not be completed.
    return (
      <Notice tone="info" testId="truncated-warning" icon={<Info aria-hidden className="size-4" />}>
        <span>
          <strong className="font-semibold">Everything is loaded except part of {nameList(truncatedIn)}.</strong> Yonsei returns at most
          200 rows per request, and {truncatedIn.length === 1 ? 'this part lists' : 'these parts list'} more than that with nothing left
          to narrow them by.
        </span>
      </Notice>
    );
  }
  return (
    <Notice tone="warn" testId="truncated-warning" icon={<TriangleAlert aria-hidden className="size-4" />}>
      {mode === 'keyword' ? (
        <span>
          <strong className="font-semibold">Some matches may be missing.</strong> Yonsei’s keyword search goes through every term at once
          and stops at 200 rows; only the ones from {term ? termLabel(term, semesters) : 'this term'} are listed here. Use a more
          specific keyword — or Browse with “Total search”, which looks in this term only.
        </span>
      ) : (
        <span>
          <strong className="font-semibold">Some courses are missing.</strong> Yonsei returns at most 200 rows per request and this
          search could not be split any further — add a college, department, grade or credit value to see them all.
        </span>
      )}
    </Notice>
  );
}

function Notices() {
  const results = useApp((s) => s.results);
  const reload = useApp((s) => s.reload);
  const term = useApp(selectTerm);
  const semesters = useApp((s) => s.meta?.semesters);
  const count = results.courses.length;
  const sparse = results.status === 'done' && results.query?.mode === 'english' && count > 0 && count < SPARSE_TERM_THRESHOLD;
  return (
    <>
      {results.truncated && <TruncationNotice />}
      {results.status === 'error' && count > 0 && (
        <Notice tone="danger" icon={<CircleAlert aria-hidden className="size-4" />}>
          <span>
            Loading stopped early: {results.error} Showing the {count.toLocaleString()} courses received so far.
          </span>
          <Button size="sm" icon={<RotateCw aria-hidden className="size-3.5" />} onClick={() => reload()}>
            Retry
          </Button>
        </Notice>
      )}
      {sparse && term && (
        <Notice tone="info" testId="sparse-term" icon={<Info aria-hidden className="size-4" />}>
          <span>
            Only {count} English {count === 1 ? 'lecture is' : 'lectures are'} published for {termLabel(term, semesters)} so far. Earlier
            terms are complete:
          </span>
          <TermSwitches />
        </Notice>
      )}
    </>
  );
}

function ColumnsMenu() {
  const columns = useApp((s) => s.columns);
  const setColumns = useApp((s) => s.setColumns);
  const resetColumns = useApp((s) => s.resetColumns);
  const hideable = COLUMNS.filter((c) => c.canHide);
  const shown = hideable.filter((c) => columns[c.id] !== false).length;
  return (
    <Popover
      label="Columns"
      panelClassName="right-0 left-auto w-60"
      trigger={(props) => (
        <Button {...props} size="sm" icon={<Columns3 aria-hidden className="size-3.5" />} data-testid="columns-menu">
          Columns
          <span className="tnum text-subtle">
            {shown}/{hideable.length}
          </span>
        </Button>
      )}
    >
      <div className="flex max-h-[min(38rem,72vh)] flex-col">
        <ul className="min-h-0 flex-1 overflow-y-auto p-1" role="group" aria-label="Visible columns">
          {hideable.map((column) => (
            <li key={column.id}>
              <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-[13px] hover:bg-sunken has-[:focus-visible]:bg-sunken">
                <input
                  type="checkbox"
                  className="size-3.5 accent-(--primary)"
                  checked={columns[column.id] !== false}
                  data-testid={`column-toggle-${column.id}`}
                  onChange={(e) => setColumns({ ...columns, [column.id]: e.target.checked })}
                />
                {column.label}
              </label>
            </li>
          ))}
        </ul>
        <div className="flex justify-end border-t border-line px-2 py-1.5">
          <Button size="sm" variant="ghost" onClick={resetColumns}>
            Reset to default
          </Button>
        </div>
      </div>
    </Popover>
  );
}

function Centered({ icon, title, children, testId }: { icon: ReactNode; title: string; children?: ReactNode; testId?: string }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto bg-surface p-8" data-testid={testId}>
      <div className="flex max-w-md flex-col items-center gap-3 text-center">
        <span className="inline-flex size-11 items-center justify-center rounded-full bg-sunken text-muted">{icon}</span>
        <h2 className="text-[15px] font-semibold text-fg">{title}</h2>
        <div className="flex flex-col items-center gap-3 text-[13px] text-muted">{children}</div>
      </div>
    </div>
  );
}

const LOADING_HINT: Record<SearchMode, string> = {
  english: 'Yonsei sends every English lecture of the term in one answer, which takes 10 to 30 seconds. After that it comes from the local cache.',
  online: 'Yonsei sends every online lecture of the term in one answer, which can take a while. After that it comes from the local cache.',
  browse: 'Large selections are collected college by college and department by department; the courses appear as they arrive.',
  keyword: 'Yonsei searches the courses of every term at once, which can take up to a minute.',
};

/** No rows yet: a whole term can be one slow request, so say what is going on instead of only showing placeholders. */
function LoadingBody() {
  const mode = useApp((s) => s.results.query?.mode ?? s.mode);
  const progress = useApp((s) => s.results.progress);
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <TableSkeleton />
      <div className="pointer-events-none absolute inset-x-0 top-20 flex justify-center px-4">
        <div className="flex max-w-md items-start gap-3 rounded-lg border border-line bg-surface px-4 py-3 shadow-pop" data-testid="loading-note">
          <Spinner className="mt-0.5 size-4 shrink-0 text-primary-ink" />
          <div className="min-w-0 text-[13px]">
            <p className="font-medium text-fg">
              Loading courses from Yonsei…
              {progress && progress.total > 1 && (
                <span className="tnum font-normal text-muted">
                  {' '}
                  {progress.completed} of {progress.total} requests
                </span>
              )}
            </p>
            <p className="mt-0.5 text-muted">{LOADING_HINT[mode]}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

const IDLE_TEXT: Record<SearchMode, { title: string; body: string }> = {
  browse: {
    title: 'Choose a category to browse',
    body: 'Pick a category above — optionally a college, department, grade, credits or campus — and press Search.',
  },
  keyword: {
    title: 'Search by keyword',
    body: 'Choose what to search in (course code, title, professor, …), type at least two characters and press Search.',
  },
  english: { title: 'Nothing loaded yet', body: 'Pick a term to load its English lectures.' },
  online: { title: 'Nothing loaded yet', body: 'Pick a term to load its online lectures.' },
};

const EMPTY_TITLE: Record<SearchMode, (term: string) => string> = {
  english: (t) => `No English lectures are published for ${t} yet`,
  online: (t) => `Yonsei lists no online lectures for ${t}`,
  browse: (t) => `No courses match this search in ${t}`,
  keyword: (t) => `No courses match this keyword in ${t}`,
};

export function Results() {
  const { all, filtered, ctx } = useFilteredCourses();
  const status = useApp((s) => s.results.status);
  const error = useApp((s) => s.results.error);
  const truncated = useApp((s) => s.results.truncated);
  const mode = useApp((s) => s.mode);
  const filters = useApp((s) => s.filters);
  const categories = useApp((s) => s.categories);
  const setFilters = useApp((s) => s.setFilters);
  const resetFilters = useApp((s) => s.resetFilters);
  const reload = useApp((s) => s.reload);
  const term = useApp(selectTerm);
  const semesters = useApp((s) => s.meta?.semesters);
  const metaStatus = useApp((s) => s.metaStatus);
  const metaError = useApp((s) => s.metaError);
  const init = useApp((s) => s.init);

  const active = activeFilters(filters, ctx, categories);
  const termName = term ? termLabel(term, semesters) : 'this term';

  let body: ReactNode;
  if (!term && metaStatus === 'error') {
    body = (
      <Centered icon={<CircleAlert aria-hidden className="size-5" />} title="Could not reach the course server" testId="state-error">
        <p>{metaError}</p>
        <Button variant="primary" icon={<RotateCw aria-hidden className="size-3.5" />} onClick={() => void init()}>
          Retry
        </Button>
      </Centered>
    );
  } else if (!term) {
    body = <TableSkeleton />;
  } else if (status === 'loading' && all.length === 0) {
    body = <LoadingBody />;
  } else if (status === 'idle') {
    body = (
      <Centered icon={<SlidersHorizontal aria-hidden className="size-5" />} title={IDLE_TEXT[mode].title} testId="state-idle">
        <p>{IDLE_TEXT[mode].body}</p>
      </Centered>
    );
  } else if (status === 'error' && all.length === 0) {
    body = (
      <Centered icon={<CircleAlert aria-hidden className="size-5" />} title="The courses could not be loaded" testId="state-error">
        <p>{error}</p>
        <Button variant="primary" icon={<RotateCw aria-hidden className="size-3.5" />} onClick={() => reload()}>
          Retry
        </Button>
      </Centered>
    );
  } else if (all.length === 0 && mode === 'keyword' && truncated) {
    // The notice above explains the 200-row limit; "try a broader search" would be the wrong advice here.
    body = (
      <Centered icon={<SearchX aria-hidden className="size-5" />} title={`None of the first 200 matches are from ${termName}`} testId="state-empty">
        <p>Use a more specific keyword — or Browse with “Total search”, which looks in this term only.</p>
      </Centered>
    );
  } else if (all.length === 0) {
    body = (
      <Centered icon={<SearchX aria-hidden className="size-5" />} title={EMPTY_TITLE[mode](termName)} testId="state-empty">
        {mode === 'online' ? (
          // Yonsei's own "all online lectures" list was empty for every term checked (2025–2027).
          <p>Yonsei’s separate list of online lectures is often empty. Courses taught online are still in English lectures and Browse — use the Delivery filter there.</p>
        ) : (
          <>
            <p>
              {mode === 'english'
                ? 'Yonsei publishes a term’s courses shortly before registration opens, so the upcoming term can be empty or incomplete. Earlier terms are complete:'
                : 'Try a broader search — or look in an earlier term:'}
            </p>
            <TermSwitches />
          </>
        )}
      </Centered>
    );
  } else if (filtered.length === 0) {
    body = (
      <Centered icon={<FilterX aria-hidden className="size-5" />} title="Every loaded course is hidden by your filters" testId="state-filtered-empty">
        <p>
          {all.length.toLocaleString()} {all.length === 1 ? 'course is' : 'courses are'} loaded for {termName}. Remove a filter to see{' '}
          {all.length === 1 ? 'it' : 'them'}:
        </p>
        <div className="flex flex-wrap justify-center gap-1.5">
          {active.map((f) => (
            <FilterChip key={f.key} label={f.label} onRemove={() => setFilters(f.clear)} />
          ))}
        </div>
        <Button variant="primary" onClick={resetFilters}>
          Reset filters
        </Button>
      </Centered>
    );
  } else {
    body = <ResultsTable courses={filtered} />;
  }

  return (
    <section aria-label="Results" className="flex min-h-0 flex-1 flex-col">
      <Notices />
      <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line bg-surface px-4 py-1.5">
        <p className="tnum flex shrink-0 items-center gap-2 text-[13px] text-muted" aria-live="polite" data-testid="result-count">
          <span>
            <strong className="font-semibold text-fg">{filtered.length.toLocaleString()}</strong> of {all.length.toLocaleString()}{' '}
            {all.length === 1 ? 'course' : 'courses'}
          </span>
          {status === 'loading' && <Spinner className="size-3.5 text-primary-ink" />}
        </p>
        <div className="flex min-w-0 flex-1 basis-56 flex-wrap items-center gap-1.5" aria-label="Active filters" data-testid="active-filters">
          {active.map((f) => (
            <FilterChip key={f.key} label={f.label} onRemove={() => setFilters(f.clear)} />
          ))}
          {active.length > 0 && (
            <Button size="sm" variant="ghost" onClick={resetFilters} data-testid="reset-filters" title="Back to the default filters">
              Reset filters
            </Button>
          )}
        </div>
        <ColumnsMenu />
      </div>
      {body}
    </section>
  );
}

function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="inline-flex h-6 max-w-64 items-center gap-0.5 rounded bg-sunken pr-0.5 pl-2 text-xs text-muted" data-testid="filter-chip">
      <span className="truncate" title={label}>
        {label}
      </span>
      <button
        type="button"
        aria-label={`Remove filter: ${label}`}
        onClick={onRemove}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded text-subtle hover:bg-line hover:text-fg"
      >
        <X aria-hidden className="size-3" />
      </button>
    </span>
  );
}
