import { useMemo } from 'react';
import { buildFacets, type ClientFilters } from '../lib/filters';
import { DAY_LONG, DAY_SHORT, WEEKDAYS } from '../lib/time';
import { useApp } from '../store/app';
import type { Weekday } from '../types';
import { cx, MultiSelect, TextField, TogglePill } from './ui';

function ExcludedDays({ value, onChange }: { value: Weekday[]; onChange: (days: Weekday[]) => void }) {
  return (
    <div role="group" aria-label="Excluded days" className="flex shrink-0 items-center gap-1.5">
      <span className="text-[13px] text-muted" id="excluded-days-label">
        Exclude days
      </span>
      <div className="flex overflow-hidden rounded-full border border-line-strong bg-surface">
        {WEEKDAYS.map((day) => {
          const excluded = value.includes(day);
          return (
            <button
              key={day}
              type="button"
              aria-pressed={excluded}
              aria-label={`Exclude ${DAY_LONG[day]}`}
              title={excluded ? `Courses meeting on ${DAY_LONG[day]} are hidden` : `Hide courses that meet on ${DAY_LONG[day]}`}
              data-testid={`exclude-day-${day}`}
              onClick={() => onChange(excluded ? value.filter((d) => d !== day) : [...value, day].sort((a, b) => a - b))}
              className={cx(
                'h-[26px] border-l border-line px-2 text-[12px] transition-colors first:border-l-0 focus-visible:-outline-offset-2',
                excluded ? 'bg-danger-soft font-medium text-danger line-through decoration-2' : 'text-muted hover:bg-raised hover:text-fg',
              )}
            >
              {DAY_SHORT[day]}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Client-side filters over the loaded results. Everything here is instant — no network. */
export function FilterBar() {
  const filters = useApp((s) => s.filters);
  const setFilters = useApp((s) => s.setFilters);
  const courses = useApp((s) => s.results.courses);
  const categories = useApp((s) => s.categories);
  const mode = useApp((s) => s.mode);
  const facets = useMemo(() => buildFacets(courses, categories), [courses, categories]);
  const set = <K extends keyof ClientFilters>(key: K) => (value: ClientFilters[K]) => setFilters({ [key]: value });

  return (
    <section aria-label="Filters" className="border-b border-line bg-surface px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
        <TextField
          label="Filter loaded courses"
          hideLabel
          search
          className="w-full min-[700px]:w-64"
          value={filters.text}
          onChange={set('text')}
          placeholder="Filter by name, code, professor…"
          hint="Matches course name, code, professor, department and notes"
        />
        <TogglePill
          checked={filters.exchangeOnly}
          onChange={set('exchangeOnly')}
          testId="filter-exchange"
          title="Only courses Yonsei marks as available to overseas exchange students"
        >
          Exchange-eligible only
        </TogglePill>
        <MultiSelect
          label="Category"
          options={facets.categories}
          selected={filters.categories}
          onChange={set('categories')}
          testId="filter-category"
          disabled={mode === 'browse'}
          disabledReason="In Browse mode the category is chosen in the search form above"
          emptyText="Categories are not loaded yet."
        />
        <ExcludedDays value={filters.excludedDays} onChange={set('excludedDays')} />
        <TogglePill checked={filters.hideUnscheduled} onChange={set('hideUnscheduled')} testId="filter-unscheduled" title="Hide courses without scheduled meetings">
          Hide unscheduled
        </TogglePill>
        <MultiSelect label="Campus" options={facets.campuses} selected={filters.campuses} onChange={set('campuses')} testId="filter-campus" />
        <MultiSelect
          label="Department"
          options={facets.departments}
          selected={filters.departments}
          onChange={set('departments')}
          searchable
          testId="filter-department"
        />
        <MultiSelect label="Credits" options={facets.credits} selected={filters.credits} onChange={set('credits')} testId="filter-credits" />
        <MultiSelect label="Course type" options={facets.courseTypes} selected={filters.courseTypes} onChange={set('courseTypes')} searchable />
        <MultiSelect label="Delivery" options={facets.deliveries} selected={filters.deliveries} onChange={set('deliveries')} />
        <MultiSelect label="Language" options={facets.languages} selected={filters.languages} onChange={set('languages')} />
        <span aria-hidden className="mx-0.5 hidden h-5 w-px bg-line sm:block" />
        <TogglePill checked={filters.englishOnly} onChange={set('englishOnly')} testId="filter-english">
          English only
        </TogglePill>
        <TogglePill checked={filters.hideCancelled} onChange={set('hideCancelled')} testId="filter-cancelled">
          Hide cancelled
        </TogglePill>
        <TogglePill
          checked={filters.hideClashing}
          onChange={set('hideClashing')}
          testId="filter-clashing"
          title="Hide courses that share a period with a course on your calendar"
        >
          Hide clashes
        </TogglePill>
      </div>
    </section>
  );
}
