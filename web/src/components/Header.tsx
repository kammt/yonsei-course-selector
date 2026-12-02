import { CalendarDays, Monitor, Moon, Sun } from 'lucide-react';
import { countSaved } from '../lib/plan';
import type { ThemeSetting } from '../lib/storage';
import { semesterLabel, yearOptions } from '../lib/terms';
import { selectPlan, selectTerm, useApp } from '../store/app';
import { cx, Select } from './ui';

const THEMES: { value: ThemeSetting; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light theme', icon: Sun },
  { value: 'dark', label: 'Dark theme', icon: Moon },
  { value: 'system', label: 'Match system theme', icon: Monitor },
];

function ThemeToggle() {
  const theme = useApp((s) => s.theme);
  const setTheme = useApp((s) => s.setTheme);
  return (
    <div role="radiogroup" aria-label="Theme" className="flex items-center rounded-lg border border-header-line bg-header-control p-0.5">
      {THEMES.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={theme === value}
          aria-label={label}
          title={label}
          data-testid={`theme-${value}`}
          onClick={() => setTheme(value)}
          className={cx(
            'inline-flex size-7 items-center justify-center rounded-md transition-colors focus-visible:outline-header-fg',
            theme === value ? 'bg-header-fg text-header shadow-sm' : 'text-header-muted hover:text-header-fg',
          )}
        >
          <Icon aria-hidden className="size-4" />
        </button>
      ))}
    </div>
  );
}

function TermSelector() {
  const term = useApp(selectTerm);
  const meta = useApp((s) => s.meta);
  const setTerm = useApp((s) => s.setTerm);
  if (!term) {
    return <div className="skeleton h-8 w-56 opacity-30" aria-label="Loading terms" />;
  }
  const semesters = meta?.semesters ?? [];
  const semesterOptions = semesters.some((s) => s.code === term.semester)
    ? semesters
    : [...semesters, { code: term.semester, name: semesterLabel(term.semester) }];
  const years = yearOptions(meta?.defaultTerm.year ?? term.year, term.year);
  return (
    <div className="flex items-center gap-1.5 max-[519px]:order-last max-[519px]:w-full" role="group" aria-label="Term">
      <Select label="Year" hideLabel tone="header" className="w-[84px]" value={term.year} onChange={(e) => setTerm({ ...term, year: e.target.value })}>
        {years.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </Select>
      <Select
        label="Semester"
        hideLabel
        tone="header"
        className="w-[152px] max-[519px]:flex-1"
        value={term.semester}
        onChange={(e) => setTerm({ ...term, semester: e.target.value })}
      >
        {semesterOptions.map((s) => (
          <option key={s.code} value={s.code}>
            {s.name}
          </option>
        ))}
      </Select>
    </div>
  );
}

export function Header() {
  const savedCount = useApp((s) => selectPlan(s).saved.length);
  const anySaved = useApp((s) => countSaved(s.plans));
  const setPlanOpen = useApp((s) => s.setPlanOpen);
  return (
    <header className="relative z-20 flex h-(--header-h) shrink-0 flex-wrap content-center items-center gap-x-3 gap-y-2 border-b border-header-line bg-header px-4 text-header-fg sm:gap-x-5">
      <h1 className="flex min-w-0 items-baseline gap-2 max-[519px]:flex-1">
        <span className="font-serif text-[21px] leading-none font-semibold tracking-[-0.01em]">Yonsei</span>
        <span className="truncate text-[13px] font-medium tracking-wide text-header-muted min-[520px]:max-[719px]:hidden">Course Planner</span>
      </h1>
      <span aria-hidden className="hidden h-5 w-px bg-header-line sm:block" />
      <TermSelector />
      <div className="flex-1 max-[519px]:hidden" />
      <ThemeToggle />
      <button
        type="button"
        onClick={() => setPlanOpen(true)}
        data-testid="open-plan"
        aria-label={`Open my plan, ${savedCount} saved ${savedCount === 1 ? 'course' : 'courses'}`}
        className="inline-flex h-8 items-center gap-2 rounded-md border border-header-line bg-header-control pr-1.5 pl-2.5 text-[13px] font-medium transition-colors hover:bg-header-control-hover focus-visible:outline-header-fg plan:hidden"
      >
        <CalendarDays aria-hidden className="size-4" />
        <span className="hidden min-[640px]:inline">My plan</span>
        <span
          data-testid="plan-count"
          title={anySaved > savedCount ? `${anySaved} saved across all terms` : undefined}
          className="tnum inline-flex h-5 min-w-5 items-center justify-center rounded bg-header-fg px-1 text-xs font-semibold text-header"
        >
          {savedCount}
        </span>
      </button>
    </header>
  );
}
