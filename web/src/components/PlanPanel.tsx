import {
  Bookmark,
  CalendarCheck,
  CalendarPlus,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  TriangleAlert,
  Upload,
  X,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { hourRange, layoutDay, visibleDays, type CalendarEntry, type PositionedEntry } from '../lib/calendarLayout';
import { clashesWith } from '../lib/conflicts';
import { softHyphenate } from '../lib/courses';
import { buildCsv, buildJson, buildXlsx, downloadBlob } from '../lib/download';
import { buildExportRows, exportFileName } from '../lib/export';
import { colorOf, countSaved, planCredits } from '../lib/plan';
import { buildBackup, parseBackup } from '../lib/storage';
import { parseTermKey, termKey, termLabel } from '../lib/terms';
import { DAY_LONG, DAY_SHORT, formatMeeting, formatMeetings, formatPeriods, formatRange } from '../lib/time';
import { selectTerm, useApp } from '../store/app';
import { usePlanInfo, type PlanInfo } from '../store/derived';
import type { Course, Weekday } from '../types';
import { Badge, Button, cx, IconButton, Popover } from './ui';

const HOUR_HEIGHT = 46;

/** "ISF6145" → "ISF" + break opportunity + "6145", so a narrow block wraps between letters and digits. */
const breakableCode = (code: string): string => code.replace(/^([A-Za-z]+)(?=\d)/, '$1\u200b');

// ─────────────────────────────── calendar ───────────────────────────────

function CalendarBlock({ entry, info, startHour }: { entry: PositionedEntry; info: PlanInfo; startHour: number }) {
  const openDetail = useApp((s) => s.openDetail);
  const { course, meeting } = entry;
  const clashes = info.conflicts.get(course.id) ?? [];
  // Only the blocks that actually overlap another course are marked, not every block of a clashing course.
  const clashing = clashes.some((other) =>
    other.meetings.some((m) => m.day === meeting.day && m.periods.some((p) => meeting.periods.includes(p))),
  );
  const top = ((meeting.start - startHour * 60) / 60) * HOUR_HEIGHT;
  const height = ((meeting.end - meeting.start) / 60) * HOUR_HEIGHT;
  const compact = height < 60;
  const narrow = entry.columns > 1;
  const room = meeting.room ?? (course.meetings.length === 1 ? course.roomText : '');
  // Day columns are narrow: long words get soft hyphens so they wrap at a sensible place.
  const name = softHyphenate(course.name);
  const label = [
    course.name,
    course.fullCode,
    `${DAY_LONG[meeting.day]} ${formatRange(meeting.start, meeting.end)}`,
    room && `room ${room}`,
    clashing && `clashes with ${clashes.map((c) => c.name).join(', ')}`,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <button
      type="button"
      onClick={() => openDetail(course)}
      aria-label={label}
      title={label}
      data-testid="calendar-block"
      data-course-id={course.id}
      data-clash={clashing ? 'true' : undefined}
      className={cx(
        // A column, because a button centres its content vertically: the text of a long block must start at its top.
        'course-color absolute flex flex-col items-stretch justify-start overflow-hidden *:shrink-0 rounded-[5px] border-l-[3px] py-1 text-left transition-shadow hover:z-10 hover:shadow-pop',
        entry.columns > 2 ? 'px-px' : 'px-1',
        `course-color-${colorOf(info.plan, course.id)}`,
        'border-(--cc-bd) bg-(--cc-bg) text-(--cc-fg)',
        clashing && 'clash-hatch outline-[1.5px] -outline-offset-[1.5px] outline-danger outline-dashed',
      )}
      style={{
        top: top + 1,
        height: Math.max(height - 2, 14),
        left: `calc(${(entry.column / entry.columns) * 100}% + 1px)`,
        width: `calc(${100 / entry.columns}% - 2px)`,
      }}
    >
      {narrow ? (
        <>
          {clashing && (
            <span className="mb-0.5 block text-danger" data-testid="block-clash-icon">
              <TriangleAlert aria-hidden className="size-3" strokeWidth={2.5} />
            </span>
          )}
          {entry.columns > 2 ? (
            // Three or more courses side by side leave room for the code only, turned on its side.
            <span className="tnum block text-[10.5px] leading-none font-semibold whitespace-nowrap [writing-mode:vertical-rl]">{course.code}</span>
          ) : (
            <>
              <span className="tnum block text-[10.5px] leading-tight font-semibold [overflow-wrap:anywhere]">{breakableCode(course.code)}</span>
              <span className="mt-0.5 line-clamp-4 text-[10.5px] leading-[1.25] opacity-90 [overflow-wrap:anywhere]">{name}</span>
            </>
          )}
        </>
      ) : (
        <>
          {clashing && (
            <span className="absolute top-0.5 right-0.5 inline-flex rounded-sm bg-surface/85 p-px text-danger" data-testid="block-clash-icon">
              <TriangleAlert aria-hidden className="size-3" strokeWidth={2.5} />
            </span>
          )}
          <span className={cx('block text-[10.5px] leading-[1.25] font-semibold [overflow-wrap:anywhere]', compact ? 'line-clamp-1' : 'line-clamp-3', clashing && 'pr-3.5')}>
            {name}
          </span>
          <span className="tnum mt-0.5 block truncate text-[10.5px] leading-tight opacity-85">{course.code}</span>
          {room && <span className="block truncate text-[10.5px] leading-tight opacity-85">{room}</span>}
        </>
      )}
    </button>
  );
}

function GhostBlock({ entry, startHour, clashing }: { entry: CalendarEntry; startHour: number; clashing: boolean }) {
  const { meeting, course } = entry;
  const top = ((meeting.start - startHour * 60) / 60) * HOUR_HEIGHT;
  const height = ((meeting.end - meeting.start) / 60) * HOUR_HEIGHT;
  return (
    <div
      aria-hidden
      data-testid="calendar-ghost"
      className={cx(
        'pointer-events-none absolute inset-x-px z-20 overflow-hidden rounded-[5px] border-[1.5px] border-dashed px-1.5 py-1',
        clashing ? 'border-danger bg-danger-soft/80 text-danger' : 'border-primary bg-primary-soft/80 text-primary-ink',
      )}
      style={{ top: top + 1, height: Math.max(height - 2, 14) }}
    >
      <span className="line-clamp-3 text-[11px] leading-[1.25] font-semibold [overflow-wrap:anywhere]">
        {clashing && <TriangleAlert className="mr-1 inline size-3 align-[-1.5px]" strokeWidth={2.5} />}
        {softHyphenate(course.name)}
      </span>
    </div>
  );
}

function WeekCalendar({ info }: { info: PlanInfo }) {
  const hover = useApp((s) => s.hover);
  const term = useApp(selectTerm);
  const ghostCourse = hover && term && termKey(hover) === termKey(term) && !info.calendarIds.has(hover.id) ? hover : null;

  const { days, startHour, endHour, byDay, ghosts } = useMemo(() => {
    const entries: CalendarEntry[] = info.calendar.flatMap((course) => course.meetings.map((meeting) => ({ course, meeting, ghost: false })));
    const ghostEntries: CalendarEntry[] = ghostCourse ? ghostCourse.meetings.map((meeting) => ({ course: ghostCourse, meeting, ghost: true })) : [];
    const meetings = [...entries, ...ghostEntries].map((e) => e.meeting);
    const perDay = new Map<Weekday, PositionedEntry[]>();
    const shownDays = visibleDays(meetings);
    for (const day of shownDays) perDay.set(day, layoutDay(entries.filter((e) => e.meeting.day === day)));
    return { days: shownDays, ...hourRange(meetings), byDay: perDay, ghosts: ghostEntries };
  }, [info, ghostCourse]);

  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i);
  const ghostClashes = ghostCourse ? clashesWith(ghostCourse, info.slotIndex).length > 0 : false;
  const empty = info.calendar.length === 0;

  return (
    <div className="relative" data-testid="week-calendar" role="group" aria-label="Weekly calendar">
      <div className="grid" style={{ gridTemplateColumns: `34px repeat(${days.length}, minmax(0, 1fr))` }}>
        <div />
        {days.map((day) => (
          <div key={day} className="pb-1.5 text-center text-[11px] font-medium tracking-wide text-muted uppercase" data-testid="calendar-day">
            {DAY_SHORT[day]}
          </div>
        ))}
        <div className="relative" style={{ height: hours.length * HOUR_HEIGHT }} aria-hidden>
          {[...hours, endHour].map((hour, i) => (
            <span key={hour} className="tnum absolute right-1.5 -translate-y-1/2 text-[10.5px] text-subtle" style={{ top: i * HOUR_HEIGHT }}>
              {String(hour).padStart(2, '0')}
            </span>
          ))}
        </div>
        {days.map((day) => (
          <div
            key={day}
            className="relative border-l border-line last:border-r"
            style={{
              height: hours.length * HOUR_HEIGHT,
              backgroundImage: 'linear-gradient(to bottom, var(--line) 1px, transparent 1px)',
              backgroundSize: `100% ${HOUR_HEIGHT}px`,
            }}
          >
            {byDay.get(day)?.map((entry, i) => <CalendarBlock key={`${entry.course.id}-${i}`} entry={entry} info={info} startHour={startHour} />)}
            {ghosts
              .filter((g) => g.meeting.day === day)
              .map((g, i) => (
                <GhostBlock key={i} entry={g} startHour={startHour} clashing={ghostClashes} />
              ))}
          </div>
        ))}
      </div>
      <div className="ml-[34px] border-t border-line" />
      {empty && !ghostCourse && (
        <div className="pointer-events-none absolute inset-0 top-6 flex items-center justify-center pl-[34px]">
          <p className="max-w-56 rounded-md bg-surface/90 px-3 py-2 text-center text-[13px] text-muted">
            Your week is empty. Use <CalendarPlus aria-hidden className="mx-0.5 inline size-3.5 align-[-2px]" />
            <span className="sr-only">the calendar button</span> on a course to place it here.
          </p>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────── conflicts ───────────────────────────────

function ConflictWarning({ info }: { info: PlanInfo }) {
  const openDetail = useApp((s) => s.openDetail);
  if (info.pairs.length === 0) return null;
  const linkClass = 'rounded-sm text-left font-medium text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg';
  return (
    <div className="rounded-lg border border-warn-line bg-warn-soft px-3 py-2.5" role="alert" data-testid="conflict-warning">
      <p className="flex items-center gap-2 text-[13px] font-semibold text-fg">
        <TriangleAlert aria-hidden className="size-4 shrink-0 text-warn" />
        {info.pairs.length === 1 ? '1 time conflict' : `${info.pairs.length} time conflicts`} on your calendar
      </p>
      <ul className="mt-1.5 flex flex-col gap-1.5 pl-6">
        {info.pairs.map((pair) => (
          <li key={`${pair.a.id}|${pair.b.id}`} className="text-[13px] text-muted" data-testid="conflict-pair">
            <button type="button" className={linkClass} onClick={() => openDetail(pair.a)}>
              {pair.a.name}
            </button>{' '}
            and{' '}
            <button type="button" className={linkClass} onClick={() => openDetail(pair.b)}>
              {pair.b.name}
            </button>
            <span className="tnum block text-xs">
              {pair.overlaps.map((o) => `${formatMeeting(o)} (${formatPeriods(o.periods)})`).join(', ')}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ─────────────────────────────── saved list ───────────────────────────────

function ColorDot({ info, course }: { info: PlanInfo; course: Course }) {
  const on = info.calendarIds.has(course.id);
  return (
    <span
      aria-hidden
      className={cx(
        'mt-1 size-2.5 shrink-0 rounded-[3px] border',
        on ? `course-color course-color-${colorOf(info.plan, course.id)} border-(--cc-bd) bg-(--cc-bd)` : 'border-line-strong bg-transparent',
      )}
    />
  );
}

function SavedList({ info }: { info: PlanInfo }) {
  const openDetail = useApp((s) => s.openDetail);
  const toggleCalendar = useApp((s) => s.toggleCalendar);
  const unsave = useApp((s) => s.unsave);
  if (info.plan.saved.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-line-strong px-4 py-5 text-center text-[13px] text-muted" data-testid="saved-empty">
        <p className="font-medium text-fg">No saved courses yet</p>
        <p className="mt-1">
          <Bookmark aria-hidden className="mr-0.5 inline size-3.5 align-[-2px]" /> keeps a course on this list.{' '}
          <CalendarPlus aria-hidden className="mx-0.5 inline size-3.5 align-[-2px]" /> also places it on the calendar.
        </p>
      </div>
    );
  }
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface" data-testid="saved-list">
      {info.plan.saved.map((course) => {
        const onCalendar = info.calendarIds.has(course.id);
        const clashes = info.conflicts.get(course.id) ?? [];
        const time = formatMeetings(course.meetings) || 'No fixed time';
        return (
          <li key={course.id} className="flex items-start gap-2 py-2 pr-1.5 pl-3" data-testid="saved-item" data-course-id={course.id}>
            <ColorDot info={info} course={course} />
            <div className="min-w-0 flex-1">
              <button
                type="button"
                onClick={() => openDetail(course)}
                className="block max-w-full truncate rounded-sm text-left text-[13px] font-medium text-fg hover:underline"
                title={course.name}
              >
                {course.name}
              </button>
              <p className="tnum truncate text-xs text-muted" title={`${course.fullCode} · ${time}`}>
                {course.fullCode} · {time}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 empty:hidden">
                {clashes.length > 0 && (
                  <Badge tone="warn" title={`Clashes with ${clashes.map((c) => c.name).join(', ')}`}>
                    <TriangleAlert aria-hidden className="size-3" />
                    <span data-testid="saved-clash">Clash</span>
                  </Badge>
                )}
                {course.cancelled && <Badge tone="danger">Cancelled</Badge>}
              </div>
            </div>
            <span className="tnum mt-0.5 shrink-0 text-xs whitespace-nowrap text-muted" title="Credits">
              {course.credits} cr
            </span>
            <div className="flex shrink-0 items-center">
              <IconButton
                size="sm"
                label={onCalendar ? `Remove ${course.name} from the calendar` : `Add ${course.name} to the calendar`}
                pressed={onCalendar}
                data-testid="saved-calendar-toggle"
                onClick={() => toggleCalendar(course)}
              >
                {onCalendar ? <CalendarCheck aria-hidden className="size-4" /> : <CalendarPlus aria-hidden className="size-4" />}
              </IconButton>
              <IconButton size="sm" label={`Remove ${course.name} from saved courses`} data-testid="saved-remove" onClick={() => unsave(course)}>
                <X aria-hidden className="size-4" />
              </IconButton>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

// ─────────────────────────────── export / import ───────────────────────────────

type Flash = { tone: 'ok' | 'danger'; text: string };

function ExportMenu({ info, onFlash }: { info: PlanInfo; onFlash: (flash: Flash | null) => void }) {
  const term = useApp(selectTerm);
  const semesters = useApp((s) => s.meta?.semesters);
  const plans = useApp((s) => s.plans);
  const importPlans = useApp((s) => s.importPlans);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const hasPlan = info.plan.saved.length > 0;
  const anySaved = countSaved(plans) > 0;

  const run = async (close: () => void, action: () => Promise<void> | void) => {
    setBusy(true);
    onFlash(null);
    try {
      await action();
    } catch (error) {
      onFlash({ tone: 'danger', text: error instanceof Error && error.message ? error.message : 'The export failed.' });
    } finally {
      setBusy(false);
      close();
    }
  };

  const onImport = async (file: File | undefined) => {
    if (!file) return;
    try {
      const imported = parseBackup(await file.text());
      importPlans(imported);
      const count = countSaved(imported);
      const terms = Object.keys(imported)
        .map((key) => parseTermKey(key))
        .filter((t) => t !== null)
        .map((t) => termLabel(t, semesters));
      onFlash({ tone: 'ok', text: `Imported ${count} saved ${count === 1 ? 'course' : 'courses'} (${terms.join(', ')}).` });
    } catch (error) {
      onFlash({ tone: 'danger', text: error instanceof Error && error.message ? error.message : 'The file could not be imported.' });
    }
  };

  const item = 'flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] hover:bg-sunken disabled:cursor-not-allowed disabled:opacity-50';
  const hint = 'block text-xs text-subtle';
  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        data-testid="import-file"
        aria-label="Backup file to import"
        onChange={(e) => {
          void onImport(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <Popover
        label="Export and import"
        panelClassName="right-0 left-auto w-72"
        trigger={(props) => (
          <Button {...props} size="sm" icon={<Download aria-hidden className="size-3.5" />} data-testid="export-menu">
            Export
          </Button>
        )}
      >
        {(close) => (
          <div className="p-1">
            <button
              type="button"
              className={item}
              disabled={!hasPlan || busy || !term}
              data-testid="export-xlsx"
              onClick={() =>
                run(close, async () => {
                  if (!term) return;
                  const blob = await buildXlsx(buildExportRows(info.plan), termLabel(term, semesters));
                  downloadBlob(blob, exportFileName(term, 'xlsx'));
                })
              }
            >
              <FileSpreadsheet aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" />
              <span>
                Excel workbook (.xlsx)
                <span className={hint}>Saved courses of this term, with calendar and conflicts</span>
              </span>
            </button>
            <button
              type="button"
              className={item}
              disabled={!hasPlan || busy || !term}
              data-testid="export-csv"
              onClick={() =>
                run(close, () => {
                  if (term) downloadBlob(buildCsv(buildExportRows(info.plan)), exportFileName(term, 'csv'));
                })
              }
            >
              <FileText aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" />
              <span>
                CSV (.csv)
                <span className={hint}>Same columns, for any spreadsheet app</span>
              </span>
            </button>
            <div className="my-1 border-t border-line" />
            <button
              type="button"
              className={item}
              disabled={!anySaved || busy}
              data-testid="export-json"
              onClick={() => run(close, () => downloadBlob(buildJson(buildBackup(plans)), 'yonsei-plan-backup.json'))}
            >
              <FileJson aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" />
              <span>
                Backup (.json)
                <span className={hint}>Every term’s plan, to restore or move to another browser</span>
              </span>
            </button>
            <button
              type="button"
              className={item}
              data-testid="import-json"
              onClick={() => {
                close();
                fileRef.current?.click();
              }}
            >
              <Upload aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" />
              <span>
                Import backup…
                <span className={hint}>Adds the courses of a backup file to your plan</span>
              </span>
            </button>
          </div>
        )}
      </Popover>
    </>
  );
}

// ─────────────────────────────── panel ───────────────────────────────

function OtherTerms() {
  const plans = useApp((s) => s.plans);
  const term = useApp(selectTerm);
  const semesters = useApp((s) => s.meta?.semesters);
  const setTerm = useApp((s) => s.setTerm);
  if (!term) return null;
  const others = Object.entries(plans)
    .filter(([key, plan]) => key !== termKey(term) && plan.saved.length > 0)
    .map(([key, plan]) => ({ term: parseTermKey(key), count: plan.saved.length }))
    .filter((o): o is { term: NonNullable<ReturnType<typeof parseTermKey>>; count: number } => o.term !== null)
    .sort((a, b) => termKey(b.term).localeCompare(termKey(a.term)));
  if (others.length === 0) return null;
  return (
    <div className="rounded-lg bg-sunken px-3 py-2.5 text-[13px] text-muted" data-testid="other-terms">
      <p>A plan is kept per term. You also have saved courses in:</p>
      <ul className="mt-1.5 flex flex-wrap gap-1.5">
        {others.map((o) => (
          <li key={termKey(o.term)}>
            <Button size="sm" onClick={() => setTerm(o.term)} data-testid={`other-term-${termKey(o.term)}`}>
              {termLabel(o.term, semesters)}
              <span className="tnum text-subtle">{o.count}</span>
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PlanPanel() {
  const info = usePlanInfo();
  const term = useApp(selectTerm);
  const semesters = useApp((s) => s.meta?.semesters);
  const setPlanOpen = useApp((s) => s.setPlanOpen);
  const openDetail = useApp((s) => s.openDetail);
  const [flash, setFlash] = useState<Flash | null>(null);
  const credits = planCredits(info.plan);
  const unscheduled = info.calendar.filter((c) => c.meetings.length === 0);

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-surface" data-testid="plan-panel">
      <header className="flex shrink-0 items-center gap-2 border-b border-line py-2.5 pr-3 pl-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] leading-tight font-semibold text-fg">My plan</h2>
          <p className="truncate text-xs text-muted" data-testid="plan-term">
            {term ? termLabel(term, semesters) : ' '}
          </p>
        </div>
        <ExportMenu info={info} onFlash={setFlash} />
        <IconButton label="Close my plan" className="plan:hidden" data-testid="close-plan" onClick={() => setPlanOpen(false)}>
          <X aria-hidden className="size-4.5" />
        </IconButton>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-4 px-4 py-3.5">
          {flash && (
            <div
              role={flash.tone === 'danger' ? 'alert' : 'status'}
              data-testid="plan-flash"
              className={cx(
                'flex items-start gap-2 rounded-lg border px-3 py-2 text-[13px] text-fg',
                flash.tone === 'danger' ? 'border-danger-line bg-danger-soft' : 'border-transparent bg-ok-soft',
              )}
            >
              <span className="min-w-0 flex-1">{flash.text}</span>
              <button type="button" aria-label="Dismiss" onClick={() => setFlash(null)} className="rounded p-0.5 text-muted hover:text-fg">
                <X aria-hidden className="size-3.5" />
              </button>
            </div>
          )}

          <dl className="grid grid-cols-2 gap-2" data-testid="plan-totals">
            <div className="rounded-lg bg-sunken px-3 py-2">
              <dt className="text-xs text-muted">On calendar</dt>
              <dd className="tnum mt-0.5 flex items-baseline gap-1.5">
                <span className="text-xl leading-none font-semibold text-fg" data-testid="calendar-credits">
                  {credits.calendar}
                </span>
                <span className="text-xs text-muted">
                  credits · {info.calendar.length} {info.calendar.length === 1 ? 'course' : 'courses'}
                </span>
              </dd>
            </div>
            <div className="rounded-lg bg-sunken px-3 py-2">
              <dt className="text-xs text-muted">Saved</dt>
              <dd className="tnum mt-0.5 flex items-baseline gap-1.5">
                <span className="text-xl leading-none font-semibold text-fg" data-testid="saved-credits">
                  {credits.saved}
                </span>
                <span className="text-xs text-muted">
                  credits · <span data-testid="saved-count">{info.plan.saved.length}</span> {info.plan.saved.length === 1 ? 'course' : 'courses'}
                </span>
              </dd>
            </div>
          </dl>

          <ConflictWarning info={info} />
          <WeekCalendar info={info} />

          {unscheduled.length > 0 && (
            <section aria-labelledby="no-fixed-time" data-testid="no-fixed-time">
              <h3 id="no-fixed-time" className="mb-1.5 text-[11px] font-semibold tracking-[0.06em] text-subtle uppercase">
                No fixed time
              </h3>
              <ul className="flex flex-wrap gap-1.5">
                {unscheduled.map((course) => (
                  <li key={course.id}>
                    <button
                      type="button"
                      onClick={() => openDetail(course)}
                      className={cx(
                        'course-color max-w-full truncate rounded-[5px] border-l-[3px] border-(--cc-bd) bg-(--cc-bg) px-2 py-1 text-left text-xs font-medium text-(--cc-fg)',
                        `course-color-${colorOf(info.plan, course.id)}`,
                      )}
                    >
                      {course.name} <span className="tnum font-normal opacity-85">{course.code}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-labelledby="saved-heading">
            <h3 id="saved-heading" className="mb-1.5 text-[11px] font-semibold tracking-[0.06em] text-subtle uppercase">
              Saved courses
            </h3>
            <SavedList info={info} />
          </section>

          <OtherTerms />
        </div>
      </div>
    </div>
  );
}
