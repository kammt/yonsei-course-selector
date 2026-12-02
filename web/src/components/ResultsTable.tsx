import {
  createSortedRowModel,
  columnVisibilityFeature,
  rowSortingFeature,
  tableFeatures,
  useTable,
  type ColumnDef,
  type Row,
  type SortingState,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  CalendarCheck,
  CalendarPlus,
  ChevronsUpDown,
  History,
  Paperclip,
  StickyNote,
  TriangleAlert,
} from 'lucide-react';
import { memo, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { COLUMNS, type ColumnInfo } from '../lib/columns';
import { clashesWith, findOverlaps } from '../lib/conflicts';
import { homeListing, listingsOf } from '../lib/courses';
import { isEnglish } from '../lib/filters';
import { formatMeeting, formatMeetings, meetingSortKey } from '../lib/time';
import { useApp } from '../store/app';
import { usePlanInfo } from '../store/derived';
import type { Course } from '../types';
import { Badge, cx, IconButton } from './ui';

export const ROW_HEIGHT = 44;
const WHOLE_LIST_LIMIT = 150;
const HEADER_HEIGHT = 36;

const features = tableFeatures({
  rowSortingFeature,
  columnVisibilityFeature,
  sortedRowModel: createSortedRowModel(),
});
type Features = typeof features;
type CourseRow = Row<Features, Course>;

// ─────────────────────────────── cells ───────────────────────────────

const Dash = () => <span className="text-subtle">–</span>;

/** One line of text — or two (`wrap`), for columns whose values are long. Longer text is cut; the tooltip has all of it. */
function Text({ value, wrap, className }: { value: string | null | undefined; wrap?: boolean; className?: string }) {
  if (!value) return <Dash />;
  return (
    <span className={cx(wrap ? 'line-clamp-2 leading-[1.3]' : 'block truncate', className)} title={value}>
      {value}
    </span>
  );
}

/** Marks a field Yonsei flagged as changed after publication. */
function Changed({ what }: { what: string }) {
  const label = `${what} changed after publication`;
  return (
    <span title={label} aria-label={label} role="img" data-testid="changed-mark" className="inline-flex shrink-0 text-warn">
      <History aria-hidden className="size-3.5" />
    </span>
  );
}

function describeClash(course: Course, others: Course[]): string {
  return others
    .map((other) => {
      const when = findOverlaps(course, other)
        .map((o) => formatMeeting(o))
        .join(', ');
      return `${other.name} (${other.fullCode})${when ? ` — ${when}` : ''}`;
    })
    .join('; ');
}

const ActionsCell = memo(function ActionsCell({ course }: { course: Course }) {
  const { savedIds, calendarIds } = usePlanInfo();
  const toggleSaved = useApp((s) => s.toggleSaved);
  const toggleCalendar = useApp((s) => s.toggleCalendar);
  const saved = savedIds.has(course.id);
  const onCalendar = calendarIds.has(course.id);
  return (
    <div className="flex items-center gap-0.5" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <IconButton
        size="sm"
        label={saved ? `Remove ${course.name} from saved courses` : `Save ${course.name}`}
        pressed={saved}
        data-testid="save-course"
        onClick={() => toggleSaved(course)}
      >
        <Bookmark aria-hidden className="size-4" fill={saved ? 'currentColor' : 'none'} />
      </IconButton>
      <IconButton
        size="sm"
        label={onCalendar ? `Remove ${course.name} from the calendar` : `Add ${course.name} to the calendar`}
        pressed={onCalendar}
        data-testid="calendar-course"
        onClick={() => toggleCalendar(course)}
      >
        {onCalendar ? <CalendarCheck aria-hidden className="size-4" /> : <CalendarPlus aria-hidden className="size-4" />}
      </IconButton>
    </div>
  );
});

function TimeCell({ course }: { course: Course }) {
  const { slotIndex } = usePlanInfo();
  const clashes = clashesWith(course, slotIndex);
  const text = formatMeetings(course.meetings);
  return (
    <div className="flex min-w-0 items-center gap-1">
      {clashes.length > 0 && (
        <span
          role="img"
          data-testid="clash-indicator"
          aria-label={`Clashes with ${describeClash(course, clashes)}`}
          title={`Clashes with your calendar: ${describeClash(course, clashes)}`}
          className="inline-flex shrink-0 text-warn"
        >
          <TriangleAlert aria-hidden className="size-3.5" />
        </span>
      )}
      {text ? (
        // One meeting per line (two lines fit a row); more are clamped and stay in the tooltip.
        <span className="tnum line-clamp-2 min-w-0 leading-[1.3]" title={`${text}\nYonsei: ${course.timeText}`}>
          {course.meetings.map((m, i) => (
            <span key={i} className="inline-block whitespace-nowrap">
              {m.parenthesized ? `(${formatMeeting(m)})` : formatMeeting(m)}
              {i < course.meetings.length - 1 && <>,&nbsp;</>}
            </span>
          ))}
        </span>
      ) : course.timeText ? (
        <Text value={course.timeText} />
      ) : (
        <span className="text-subtle">No fixed time</span>
      )}
      {/* The column fits one mark next to the time; a clash matters more (the detail view shows both). */}
      {course.changed.time && clashes.length === 0 && <Changed what="Time" />}
    </div>
  );
}

function NameCell({ course }: { course: Course }) {
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-1.5">
        {/* Two lines for the name when there is no subtitle line below it. */}
        <span
          className={cx('font-medium', course.subtitle ? 'truncate' : 'line-clamp-2 leading-[1.3]', course.cancelled && 'text-muted line-through')}
          title={course.name}
        >
          {course.name}
        </span>
        {course.cancelled && <Badge tone="danger">Cancelled</Badge>}
        {course.notes && (
          <span role="img" aria-label={`Note: ${course.notes}`} title={course.notes} className="inline-flex shrink-0 text-subtle">
            <StickyNote aria-hidden className="size-3.5" />
          </span>
        )}
        {course.syllabusFileId && (
          <span
            role="img"
            aria-label="The syllabus comes with a file"
            title="The syllabus comes with a file (see the course details)"
            data-testid="syllabus-file-mark"
            className="inline-flex shrink-0 text-subtle"
          >
            <Paperclip aria-hidden className="size-3.5" />
          </span>
        )}
      </div>
      {course.subtitle && (
        <div className="truncate text-xs text-muted" title={course.subtitle}>
          {course.subtitle}
        </div>
      )}
    </div>
  );
}

const cmpText = (a: string | null | undefined, b: string | null | undefined): number =>
  (a ?? '').localeCompare(b ?? '', undefined, { numeric: true, sensitivity: 'base' });
const cmpNum = (a: number, b: number): number => (a === b ? 0 : a < b ? -1 : 1);

type Def = ColumnDef<Features, Course>;

function textColumn(id: string, get: (c: Course) => string | null | undefined, render?: (c: Course) => ReactNode): Def {
  return {
    id,
    // Empty values are `undefined` so that they sort last in both directions.
    accessorFn: (c) => get(c) || undefined,
    sortUndefined: 'last',
    cell: ({ row }) => (render ? render(row.original) : <Text value={get(row.original)} />),
    sortFn: (a: CourseRow, b: CourseRow) => cmpText(get(a.original), get(b.original)),
  };
}

const columnDefs: Def[] = [
  {
    id: 'actions',
    enableSorting: false,
    enableHiding: false,
    cell: ({ row }) => <ActionsCell course={row.original} />,
  },
  textColumn('code', (c) => c.fullCode, (c) => <span className="tnum block truncate text-muted" title={c.fullCode}>{c.fullCode}</span>),
  textColumn('name', (c) => c.name, (c) => <NameCell course={c} />),
  {
    id: 'credits',
    accessorFn: (c) => c.credits,
    cell: ({ row }) => <span className="tnum">{row.original.credits}</span>,
    sortFn: (a: CourseRow, b: CourseRow) => cmpNum(a.original.credits, b.original.credits),
  },
  textColumn(
    'professor',
    (c) => c.professor,
    (c) => (
      <div className="flex min-w-0 items-center gap-1.5">
        <Text value={c.professor} />
        {c.changed.professor && <Changed what="Professor" />}
      </div>
    ),
  ),
  {
    id: 'time',
    accessorFn: (c) => (c.meetings.length > 0 ? meetingSortKey(c) : undefined),
    sortUndefined: 'last',
    cell: ({ row }) => <TimeCell course={row.original} />,
    sortFn: (a: CourseRow, b: CourseRow) => cmpNum(meetingSortKey(a.original), meetingSortKey(b.original)),
  },
  textColumn(
    'room',
    (c) => c.roomText,
    (c) => (
      <div className="flex min-w-0 items-center gap-1.5">
        <Text value={c.roomText} />
        {c.changed.room && <Changed what="Room" />}
      </div>
    ),
  ),
  textColumn(
    'department',
    (c) => homeListing(c).department,
    (c) => {
      const [home, ...others] = listingsOf(c);
      return (
        <div className="flex min-w-0 items-center gap-1.5">
          <Text value={home.department} wrap />
          {others.length > 0 && <Badge title={`Also listed under: ${others.map((l) => l.department).join('; ')}`}>+{others.length}</Badge>}
        </div>
      );
    },
  ),
  textColumn('campus', (c) => c.campus),
  textColumn('courseType', (c) => homeListing(c).courseType),
  textColumn('grade', (c) => {
    const grade = homeListing(c).grade;
    return grade === '0' ? 'Any' : grade;
  }),
  textColumn('language', (c) => c.language, (c) => (isEnglish(c) ? <Badge tone="primary">English</Badge> : <Text value={c.language} />)),
  {
    id: 'exchange',
    accessorFn: (c) => c.exchangeEligible,
    cell: ({ row }) => (row.original.exchangeEligible ? <Badge tone="ok">Eligible</Badge> : <Badge>Not eligible</Badge>),
    sortFn: (a: CourseRow, b: CourseRow) => cmpNum(a.original.exchangeEligible ? 0 : 1, b.original.exchangeEligible ? 0 : 1),
  },
  textColumn('evaluation', (c) => c.evaluation),
  textColumn('delivery', (c) => c.delivery),
  textColumn('session', (c) => c.session),
  textColumn('notes', (c) => c.notes),
  {
    id: 'cancelled',
    accessorFn: (c) => c.cancelled,
    cell: ({ row }) => (row.original.cancelled ? <Badge tone="danger">Cancelled</Badge> : <Dash />),
    sortFn: (a: CourseRow, b: CourseRow) => cmpNum(a.original.cancelled ? 0 : 1, b.original.cancelled ? 0 : 1),
  },
];

const INFO: Record<string, ColumnInfo> = Object.fromEntries(COLUMNS.map((c) => [c.id, c]));

// ─────────────────────────────── table ───────────────────────────────

export function ResultsTable({ courses }: { courses: Course[] }) {
  const sort = useApp((s) => s.sort);
  const setSort = useApp((s) => s.setSort);
  const columnVisibility = useApp((s) => s.columns);
  const setColumns = useApp((s) => s.setColumns);
  const openDetail = useApp((s) => s.openDetail);
  const setHover = useApp((s) => s.setHover);
  const detailId = useApp((s) => s.detail?.id);
  const { calendarIds } = usePlanInfo();

  const table = useTable({
    features,
    columns: columnDefs,
    data: courses,
    getRowId: (course) => course.id,
    state: { sorting: sort as SortingState, columnVisibility },
    onSortingChange: (updater) => setSort(typeof updater === 'function' ? updater(useApp.getState().sort) : updater),
    onColumnVisibilityChange: (updater) => setColumns(typeof updater === 'function' ? updater(useApp.getState().columns) : updater),
    enableSortingRemoval: true,
    // First click: A→Z, fewest credits, earliest in the week.
    sortDescFirst: false,
  });

  const rows = table.getRowModel().rows;
  const visibleColumns = table.getVisibleLeafColumns();
  // Free width goes to the columns that grow (mostly the course name); if all of those are hidden, to the last column.
  const lastId = visibleColumns.some((c) => INFO[c.id].grow) ? undefined : visibleColumns[visibleColumns.length - 1]?.id;
  const template = visibleColumns
    .map((c) => {
      const { width, grow = c.id === lastId ? 1 : 0 } = INFO[c.id];
      return grow ? `minmax(${width}px, ${grow}fr)` : `${width}px`;
    })
    .join(' ');
  const minWidth = visibleColumns.reduce((sum, c) => sum + INFO[c.id].width, 0);

  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    getItemKey: (index) => rows[index].id,
    // A short list is rendered whole, so that the browser's find-in-page reaches every row; long ones are windowed.
    overscan: rows.length <= WHOLE_LIST_LIMIT ? rows.length : 12,
  });

  // A new result set (other filters, other sort) starts at the top.
  const resetKey = useMemo(() => `${sort.map((s) => `${s.id}:${s.desc}`).join(',')}`, [sort]);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [resetKey]);

  const headerGroup = table.getHeaderGroups()[0];

  return (
    <div
      ref={scrollRef}
      role="table"
      aria-label="Courses"
      aria-rowcount={rows.length + 1}
      data-testid="results-table"
      className="min-h-0 flex-1 overflow-auto overscroll-contain bg-surface"
      onMouseLeave={() => setHover(null)}
    >
      <div style={{ minWidth }}>
        <div
          role="row"
          aria-rowindex={1}
          className="sticky top-0 z-10 grid border-b border-line-strong bg-raised text-[12px] font-medium text-muted"
          style={{ gridTemplateColumns: template, height: HEADER_HEIGHT }}
        >
          {headerGroup?.headers.map((header) => {
            const info = INFO[header.column.id];
            const sorted = header.column.getIsSorted();
            const canSort = header.column.getCanSort();
            return (
              <div
                key={header.id}
                role="columnheader"
                aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : canSort ? 'none' : undefined}
                data-col={header.column.id}
                className={cx(
                  'flex min-w-0 items-center px-2.5',
                  info.align === 'right' && 'justify-end',
                  header.column.id === 'actions' && 'sticky left-0 z-10 bg-raised',
                )}
              >
                {canSort ? (
                  <button
                    type="button"
                    onClick={header.column.getToggleSortingHandler()}
                    title={`Sort by ${info.label.toLowerCase()} (Shift-click to add to the sort)`}
                    className={cx(
                      'group -mx-1 inline-flex h-6 min-w-0 items-center gap-1 rounded px-1 tracking-wide uppercase hover:text-fg',
                      sorted && 'text-primary-ink',
                    )}
                  >
                    <span className="truncate">{info.label}</span>
                    {sorted === 'asc' ? (
                      <ArrowUp aria-hidden className="size-3 shrink-0" />
                    ) : sorted === 'desc' ? (
                      <ArrowDown aria-hidden className="size-3 shrink-0" />
                    ) : (
                      <ChevronsUpDown aria-hidden className="hidden size-3 shrink-0 opacity-60 group-hover:block group-focus-visible:block" />
                    )}
                  </button>
                ) : (
                  <span className="tracking-wide uppercase">{info.label}</span>
                )}
              </div>
            );
          })}
        </div>

        <div role="rowgroup" className="relative" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index];
            const course = row.original;
            const selected = detailId === course.id;
            return (
              <div
                key={row.id}
                role="row"
                aria-rowindex={item.index + 2}
                aria-selected={selected}
                tabIndex={0}
                data-testid="course-row"
                data-course-id={course.id}
                data-in-calendar={calendarIds.has(course.id) || undefined}
                onClick={() => openDetail(course)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.target === e.currentTarget) openDetail(course);
                }}
                onMouseEnter={() => setHover(course)}
                className={cx(
                  'absolute top-0 left-0 grid w-full cursor-pointer border-b border-line text-[13px] focus-visible:-outline-offset-2',
                  '[--row-bg:var(--surface)] hover:[--row-bg:var(--row-hover)]',
                  item.index % 2 === 1 && '[--row-bg:var(--zebra)]',
                  selected && '[--row-bg:var(--primary-soft)]! shadow-[inset_3px_0_0_var(--primary)]',
                  'bg-(--row-bg)',
                )}
                style={{ gridTemplateColumns: template, height: ROW_HEIGHT, transform: `translateY(${item.start}px)` }}
              >
                {row.getVisibleCells().map((cell) => {
                  const info = INFO[cell.column.id];
                  return (
                    <div
                      key={cell.id}
                      role="cell"
                      data-col={cell.column.id}
                      className={cx(
                        'flex min-w-0 items-center px-2.5',
                        info.align === 'right' && 'justify-end',
                        cell.column.id === 'actions' && 'sticky left-0 z-[1] bg-(--row-bg)',
                      )}
                    >
                      <div className={cx('min-w-0', cell.column.id !== 'actions' && 'w-full', info.align === 'right' && 'text-right')}>
                        <table.FlexRender cell={cell} />
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Placeholder rows while the first results are on their way. */
export function TableSkeleton() {
  return (
    <div className="min-h-0 flex-1 overflow-hidden bg-surface" aria-hidden data-testid="table-skeleton">
      <div className="border-b border-line-strong bg-raised" style={{ height: HEADER_HEIGHT }} />
      {Array.from({ length: 14 }, (_, i) => (
        <div key={i} className="flex items-center gap-4 border-b border-line px-3" style={{ height: ROW_HEIGHT }}>
          <div className="skeleton h-4 w-12" />
          <div className="skeleton h-3.5 w-24" />
          <div className="skeleton h-3.5" style={{ width: `${18 + ((i * 7) % 19)}%` }} />
          <div className="skeleton h-3.5 w-8" />
          <div className="skeleton h-3.5 w-28" />
          <div className="skeleton h-3.5 w-36" />
          <div className="skeleton hidden h-3.5 w-20 md:block" />
        </div>
      ))}
    </div>
  );
}
