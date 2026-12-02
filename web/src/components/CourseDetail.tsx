import {
  Bookmark,
  CalendarCheck,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  History,
  Paperclip,
  TriangleAlert,
  X,
} from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { buildUrl } from '../api/client';
import { clashesWith, findOverlaps } from '../lib/conflicts';
import { homeListing, listingsOf } from '../lib/courses';
import { isEnglish } from '../lib/filters';
import { DAY_LONG, formatMeeting, formatPeriods, formatRange } from '../lib/time';
import { useApi } from '../lib/useApi';
import { useApp } from '../store/app';
import { usePlanInfo } from '../store/derived';
import type {
  Course,
  CourseRef,
  DescriptionResponse,
  EquivalentsResponse,
  MileageRanksResponse,
  MileageResponse,
  MileageResult,
  MileageTerm,
  NotesResponse,
  SyllabusFileResponse,
} from '../types';
import { Badge, Button, cx, ErrorNote, IconButton, SkeletonLines } from './ui';

const courseRef = (course: Course): CourseRef => ({
  year: course.year,
  semester: course.semester,
  sysinst: course.sysinst,
  code: course.code,
  section: course.section,
  lab: course.lab,
});

const dash = '–';
const num = (v: number | null | undefined, digits = 0): string =>
  v == null || Number.isNaN(v) ? dash : v.toLocaleString(undefined, { maximumFractionDigits: digits });
const gradeText = (grade: string | null): string => (!grade ? dash : grade === '0' ? 'Any' : grade);

// ─────────────────────────────── layout bits ───────────────────────────────

function Section({ title, aside, children, testId }: { title: string; aside?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <section className="border-t border-line px-5 py-4" data-testid={testId}>
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <h3 className="text-[11px] font-semibold tracking-[0.06em] text-subtle uppercase">{title}</h3>
        {aside && <span className="text-xs text-subtle">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-subtle">{label}</dt>
      <dd className="mt-0.5 text-[13px] break-words text-fg">{children}</dd>
    </div>
  );
}

const th = 'px-2 py-1.5 text-left text-[11px] font-medium whitespace-nowrap text-subtle';
const td = 'px-2 py-1.5 align-top text-[13px]';

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-[13px] text-subtle">{children}</p>;
}

// ─────────────────────────────── sections ───────────────────────────────

function Schedule({ course }: { course: Course }) {
  if (course.meetings.length === 0) {
    return (
      <Empty>
        No fixed time{course.timeText ? ` — Yonsei lists “${course.timeText}”` : ''}
        {course.roomText ? `, room “${course.roomText}”` : ''}.
      </Empty>
    );
  }
  return (
    <>
      <div className="overflow-x-auto rounded-md border border-line">
        <table className="w-full border-collapse">
          <thead className="bg-raised">
            <tr>
              <th className={th}>Day</th>
              <th className={th}>Time</th>
              <th className={th}>Periods</th>
              <th className={th}>Room</th>
            </tr>
          </thead>
          <tbody>
            {course.meetings.map((m, i) => (
              <tr key={i} className="border-t border-line">
                <td className={td}>{DAY_LONG[m.day]}</td>
                <td className={cx(td, 'tnum whitespace-nowrap')}>{formatRange(m.start, m.end)}</td>
                <td className={cx(td, 'tnum')}>
                  {formatPeriods(m.periods)}
                  {m.parenthesized && (
                    <Badge className="ml-2" title="Yonsei prints this block in parentheses: a secondary session such as a lab or practice">
                      secondary
                    </Badge>
                  )}
                </td>
                <td className={td}>{m.room ?? <span className="text-subtle">{dash}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-subtle">
        As printed by Yonsei: <span className="tnum text-muted">{course.timeText || dash}</span>
        {course.roomText && (
          <>
            {' · '}
            <span className="text-muted">{course.roomText}</span>
          </>
        )}
      </p>
    </>
  );
}

function ChangedNote({ course }: { course: Course }) {
  const fields = [course.changed.time && 'time', course.changed.room && 'room', course.changed.professor && 'professor'].filter(Boolean);
  if (fields.length === 0) return null;
  return (
    <p className="mt-2 flex items-center gap-1.5 text-xs text-warn" data-testid="detail-changed">
      <History aria-hidden className="size-3.5 shrink-0" />
      <span className="text-muted">Changed after publication: {fields.join(', ')}.</span>
    </p>
  );
}

/**
 * The file a professor uploaded with the syllabus. Yonsei serves it only to
 * browsers signed in to its portal, so this links there instead of showing it.
 */
function SyllabusFile({ fileId }: { fileId: string }) {
  // The name is a nicety: without it (still loading, or Yonsei did not answer) the link just says what it does.
  const { data } = useApi<SyllabusFileResponse>('/api/syllabus/file', { id: fileId });
  const fileName = data?.fileName?.trim();
  return (
    <p className="mt-2.5 flex items-start gap-1.5 text-xs leading-relaxed text-muted" data-testid="detail-syllabus-file">
      <Paperclip aria-hidden className="mt-0.5 size-3.5 shrink-0 text-subtle" />
      <span className="min-w-0">
        The syllabus comes with a file:{' '}
        <a
          href={buildUrl('/api/syllabus/file/open', { id: fileId })}
          target="_blank"
          rel="noreferrer"
          data-testid="detail-syllabus-file-link"
          className="font-medium break-words text-primary-ink underline underline-offset-2"
        >
          {fileName || 'open the file'}
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
        . Yonsei only gives it to people signed in to its portal, so sign in there first in this browser.
      </span>
    </p>
  );
}

function Description({ course }: { course: Course }) {
  const syllabus = useApp((s) => s.meta?.features.syllabus === true);
  const { data, error, loading, retry } = useApi<DescriptionResponse>('/api/course/description', {
    year: course.year,
    semester: course.semester,
    sysinst: course.sysinst,
    code: course.code,
    name: course.name,
  });
  return (
    <Section title="Course description" testId="detail-description">
      {loading ? (
        <SkeletonLines lines={5} />
      ) : error ? (
        <ErrorNote message={error} onRetry={retry} />
      ) : data?.description.trim() ? (
        <p className="max-w-[68ch] text-[13px] leading-relaxed whitespace-pre-line text-fg">{data.description.trim()}</p>
      ) : (
        // Usual for graduate courses, whose syllabus has a description of its own.
        <Empty>Yonsei has no description for this course.{syllabus && ' The syllabus (button at the top) usually describes it.'}</Empty>
      )}
    </Section>
  );
}

function Notes({ course }: { course: Course }) {
  const { data, error, loading, retry } = useApi<NotesResponse>('/api/course/notes', courseRef(course));
  const notes = data?.notes ?? [];
  // The course list's note is usually the detailed ones joined with commas: shown only if it says something more.
  const squash = (text: string) => text.replace(/\s+/g, ' ').trim();
  const beyondDetails = notes.reduce((rest, note) => rest.split(squash(note.text)).join(''), squash(course.notes ?? ''));
  const listNote = course.notes && /[^\s,;/·]/.test(beyondDetails) ? course.notes : null;
  return (
    <Section title="Notes and restrictions" testId="detail-notes">
      {listNote && <p className="mb-2 text-[13px] whitespace-pre-line text-fg">{listNote}</p>}
      {loading ? (
        <SkeletonLines lines={2} />
      ) : error ? (
        <ErrorNote message={error} onRetry={retry} />
      ) : notes.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {notes.map((note, i) => (
            <li key={i} className="flex gap-2 text-[13px]">
              <span className="w-4 shrink-0 text-center text-muted" aria-hidden={!note.marker}>
                {note.marker ?? '•'}
              </span>
              <span className="min-w-0 whitespace-pre-line text-fg">{note.text}</span>
            </li>
          ))}
        </ul>
      ) : (
        !listNote && <Empty>No notes for this course.</Empty>
      )}
    </Section>
  );
}

function Equivalents({ course }: { course: Course }) {
  const { data, error, loading, retry } = useApi<EquivalentsResponse>('/api/course/equivalents', {
    sysinst: course.sysinst,
    code: course.code,
    equivalentCode: course.equivalentCode ?? '',
  });
  const courses = data?.courses ?? [];
  return (
    <Section title="Equivalent courses" aside={`Group ${course.equivalentCode}`} testId="detail-equivalents">
      {loading ? (
        <SkeletonLines lines={2} />
      ) : error ? (
        <ErrorNote message={error} onRetry={retry} />
      ) : courses.length > 0 ? (
        <ul className="divide-y divide-line rounded-md border border-line">
          {courses.map((c) => (
            <li key={c.code} className="flex items-baseline gap-3 px-3 py-1.5 text-[13px]">
              <span className="tnum w-20 shrink-0 font-medium text-muted">{c.code}</span>
              <span className="min-w-0 flex-1">{c.name}</span>
              <span className="tnum shrink-0 text-subtle">{c.credits == null ? '' : `${c.credits} cr`}</span>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>Yonsei lists no equivalent courses.</Empty>
      )}
    </Section>
  );
}

// ─────────────────────────────── mileage ───────────────────────────────

/** Successful-bid range on a 0…max-bid track; the dot is the average. The numbers are printed next to it. */
function BidRange({ result, scaleMax }: { result: MileageResult; scaleMax: number }) {
  const { minMileage: min, maxMileage: max, avgMileage: avg } = result;
  if (min == null || max == null || scaleMax <= 0) return <span className="text-subtle">{dash}</span>;
  const pct = (v: number) => `${Math.max(0, Math.min(100, (v / scaleMax) * 100))}%`;
  return (
    <span
      className="relative block h-2 w-16 rounded-full bg-primary-soft"
      role="img"
      aria-label={`Successful bids from ${min} to ${max}${avg == null ? '' : `, average ${num(avg, 1)}`}, on a scale of 0 to ${scaleMax}`}
    >
      <span className="absolute inset-y-0 min-w-1 rounded-full bg-primary" style={{ left: pct(min), right: `calc(100% - ${pct(max)})` }} />
      {avg != null && (
        <span
          className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-primary-ink"
          style={{ left: pct(avg) }}
        />
      )}
    </span>
  );
}

/** The section a mileage result is about (in a past term it can be another section than the one shown). */
const refOfResult = (course: Course, term: MileageTerm, result: MileageResult): CourseRef => ({
  year: term.year,
  semester: term.semester,
  sysinst: course.sysinst,
  code: result.code || course.code,
  section: result.section || course.section,
  lab: result.lab || course.lab,
});

function Ranks({ courseRef: ref, termName }: { courseRef: CourseRef; termName: string }) {
  const { data, error, loading, retry } = useApi<MileageRanksResponse>('/api/course/mileage/ranks', ref);
  const rows = data?.rows ?? [];
  if (loading) return <SkeletonLines lines={3} className="p-3" />;
  if (error) return <ErrorNote message={error} onRetry={retry} className="m-2" />;
  if (rows.length === 0) return <p className="p-3 text-[13px] text-subtle">Yonsei has no bidder ranking for {termName}.</p>;
  const flag = (v: string | null) => v ?? dash;
  return (
    <div className="overflow-x-auto" data-testid="mileage-ranks">
      <table className="w-full border-collapse" aria-label={`Bidder ranking, ${termName}`}>
        <thead>
          <tr>
            <th className={cx(th, 'text-right')}>Rank</th>
            <th className={cx(th, 'text-right')}>Mileage</th>
            <th className={th}>Enrolled</th>
            <th className={th} title="Major (counted within the major quota)">
              Major
            </th>
            <th className={th}>Grade</th>
            <th className={cx(th, 'text-right')} title="Number of courses the student applied for">
              Applied
            </th>
            <th className={th} title="Applied for graduation">
              Graduating
            </th>
            <th className={th} title="Taking the course for the first time">
              First time
            </th>
            <th className={th} title="Credits earned / credits required for graduation">
              Total credits
            </th>
            <th className={th} title="Credits earned last term / credits allowed">
              Last term
            </th>
            <th className={th}>Remark</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const enrolled = row.enrolled === 'Y';
            return (
              <tr key={i} className="border-t border-line">
                <td className={cx(td, 'tnum text-right text-muted')} title={row.rank === 0 ? 'Yonsei lists this bidder without a rank' : undefined}>
                  {row.rank === 0 ? dash : row.rank}
                </td>
                <td className={cx(td, 'tnum text-right font-medium')}>{num(row.mileage)}</td>
                <td className={td}>
                  {enrolled ? (
                    <span className="inline-flex items-center gap-1 text-ok">
                      <Check aria-hidden className="size-3.5" strokeWidth={2.5} />
                      <span className="text-fg">Yes</span>
                    </span>
                  ) : (
                    <span className="text-muted">{row.enrolled === 'N' ? 'No' : flag(row.enrolled)}</span>
                  )}
                </td>
                <td className={td}>{flag(row.major)}</td>
                <td className={cx(td, 'tnum')}>{flag(row.grade)}</td>
                <td className={cx(td, 'tnum text-right')}>{num(row.appliedCourses)}</td>
                <td className={td}>{flag(row.graduating)}</td>
                <td className={td}>{flag(row.firstTime)}</td>
                <td className={cx(td, 'tnum whitespace-nowrap')}>
                  {flag(row.totalCredits)}
                  {row.totalCreditsRatio != null && <span className="text-subtle"> · {num(row.totalCreditsRatio * 100)}%</span>}
                </td>
                <td className={cx(td, 'tnum whitespace-nowrap')}>
                  {flag(row.lastTermCredits)}
                  {row.lastTermCreditsRatio != null && <span className="text-subtle"> · {num(row.lastTermCreditsRatio * 100)}%</span>}
                </td>
                <td className={td}>{flag(row.remark)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const MILEAGE_COLUMNS = 16;

function Mileage({ course }: { course: Course }) {
  const { data, error, loading, retry } = useApi<MileageResponse>('/api/course/mileage', courseRef(course));
  const [openKey, setOpenKey] = useState<string | null>(null);
  const terms = data?.terms ?? [];
  const results = terms.flatMap((t) => t.results);
  const scaleMax = results.reduce((max, r) => Math.max(max, r.maxBid ?? 0, r.maxMileage ?? 0), 0);
  const latest = terms.find((t) => t.results.length > 0);
  const latestResult = latest?.results.find((r) => r.fullCode === course.fullCode) ?? latest?.results[0];

  let body: ReactNode;
  if (loading) body = <SkeletonLines lines={4} />;
  else if (error) body = <ErrorNote message={error} onRetry={retry} />;
  else if (results.length === 0) body = <Empty>Yonsei has no mileage results for this course.</Empty>;
  else {
    body = (
      <>
        {latest && latestResult && (
          <p className="mb-3 max-w-[68ch] text-[13px] text-fg" data-testid="mileage-summary">
            <span className="text-muted">{latest.name}:</span>{' '}
            <strong className="tnum font-semibold">{num(latestResult.applicants)}</strong> applicants for{' '}
            <strong className="tnum font-semibold">{num(latestResult.capacity)}</strong> seats
            {latestResult.minMileage != null && latestResult.maxMileage != null && (
              <>
                ; successful bids ranged from <strong className="tnum font-semibold">{num(latestResult.minMileage)}</strong> to{' '}
                <strong className="tnum font-semibold">{num(latestResult.maxMileage)}</strong> mileage
                {latestResult.avgMileage != null && <> (average {num(latestResult.avgMileage, 1)})</>}
              </>
            )}
            .
          </p>
        )}
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="w-full border-collapse" data-testid="mileage-table" aria-label="Mileage history by term">
            <thead className="bg-raised">
              <tr>
                <th className={th} rowSpan={2}>
                  Term
                </th>
                <th className={cx(th, 'text-right')} rowSpan={2} title="Total capacity">
                  Seats
                </th>
                <th className={cx(th, 'text-right')} rowSpan={2}>
                  Applicants
                </th>
                <th className={th} rowSpan={2} title="Seats for majors, including double majors">
                  Major quota
                </th>
                <th className={cx(th, 'border-b border-line text-center')} colSpan={6} title="Seats reserved per grade (0 = none reserved)">
                  Seats per grade
                </th>
                <th className={th} rowSpan={2} title="Whether exchange students could bid">
                  Exchange
                </th>
                <th className={cx(th, 'text-right')} rowSpan={2} title="Maximum mileage a student may bid on this course">
                  Max bid
                </th>
                <th className={cx(th, 'border-b border-line text-center')} colSpan={4}>
                  Successful bids
                </th>
              </tr>
              <tr>
                {[1, 2, 3, 4, 5, 6].map((g) => (
                  <th key={g} className={cx(th, 'tnum px-1! text-right')}>
                    {g}
                  </th>
                ))}
                <th className={cx(th, 'text-right')}>Min</th>
                <th className={cx(th, 'text-right')}>Avg</th>
                <th className={cx(th, 'text-right')}>Max</th>
                <th className={th}>Range</th>
              </tr>
            </thead>
            <tbody>
              {terms.map((term) => {
                if (term.results.length === 0) {
                  return (
                    <tr key={`${term.year}-${term.semester}`} className="border-t border-line">
                      <td className={cx(td, 'whitespace-nowrap')}>{term.name}</td>
                      <td className={cx(td, 'text-subtle')} colSpan={MILEAGE_COLUMNS - 1}>
                        No mileage bidding recorded
                      </td>
                    </tr>
                  );
                }
                return term.results.map((r, i) => {
                  const key = `${term.year}-${term.semester}-${r.fullCode}-${i}`;
                  const open = openKey === key;
                  const ratio = r.capacity && r.applicants != null ? r.applicants / r.capacity : null;
                  const otherSection = r.fullCode !== course.fullCode;
                  return (
                    <Fragment key={key}>
                      <tr className="border-t border-line" data-testid="mileage-row">
                        <td className={cx(td, 'whitespace-nowrap')}>
                          <button
                            type="button"
                            aria-expanded={open}
                            data-testid="mileage-ranks-toggle"
                            title={open ? 'Hide the bidder ranking' : 'Show the bidder ranking'}
                            onClick={() => setOpenKey(open ? null : key)}
                            className="-ml-1 inline-flex items-center gap-1 rounded px-1 py-0.5 text-left font-medium text-primary-ink hover:bg-primary-soft"
                          >
                            {open ? <ChevronDown aria-hidden className="size-3.5" /> : <ChevronRight aria-hidden className="size-3.5" />}
                            {term.name}
                          </button>
                          {(otherSection || term.results.length > 1) && <div className="tnum pl-5 text-xs text-subtle">{r.fullCode}</div>}
                        </td>
                        <td className={cx(td, 'tnum text-right')}>{num(r.capacity)}</td>
                        <td className={cx(td, 'tnum text-right whitespace-nowrap')}>
                          {num(r.applicants)}
                          {ratio != null && (
                            <span className="ml-1 text-xs text-subtle" title="Applicants per seat">
                              {ratio.toFixed(1)}×
                            </span>
                          )}
                        </td>
                        <td className={cx(td, 'tnum')}>{r.majorQuota ?? dash}</td>
                        {[0, 1, 2, 3, 4, 5].map((g) => {
                          const quota = r.gradeQuotas?.[g];
                          return (
                            <td key={g} className={cx(td, 'tnum px-1! text-right', !quota && 'text-subtle')}>
                              {num(quota)}
                            </td>
                          );
                        })}
                        <td className={td}>{r.exchangeAllowed == null ? dash : r.exchangeAllowed ? 'Yes' : 'No'}</td>
                        <td className={cx(td, 'tnum text-right')}>{num(r.maxBid)}</td>
                        <td className={cx(td, 'tnum text-right')}>{num(r.minMileage)}</td>
                        <td className={cx(td, 'tnum text-right')}>{num(r.avgMileage, 1)}</td>
                        <td className={cx(td, 'tnum text-right')}>{num(r.maxMileage)}</td>
                        <td className={cx(td, 'align-middle!')}>
                          <BidRange result={r} scaleMax={scaleMax} />
                        </td>
                      </tr>
                      {open && (
                        <tr className="border-t border-line bg-raised">
                          <td colSpan={MILEAGE_COLUMNS} className="p-0">
                            <Ranks courseRef={refOfResult(course, term, r)} termName={term.name} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                });
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-subtle">Select a term to see every bidder’s rank for that term.</p>
      </>
    );
  }
  return (
    <Section title="Mileage bidding history" aside="How contested the course was in past terms" testId="detail-mileage">
      {body}
    </Section>
  );
}

// ─────────────────────────────── drawer ───────────────────────────────

function DetailBody({ course, onClose }: { course: Course; onClose: () => void }) {
  const { savedIds, calendarIds, slotIndex } = usePlanInfo();
  const toggleSaved = useApp((s) => s.toggleSaved);
  const toggleCalendar = useApp((s) => s.toggleCalendar);
  const syllabus = useApp((s) => s.meta?.features.syllabus === true);
  const categories = useApp((s) => s.categories);
  const saved = savedIds.has(course.id);
  const onCalendar = calendarIds.has(course.id);
  const clashes = clashesWith(course, slotIndex);
  const category = categories.find((c) => c.code === course.category)?.name ?? course.category;
  const listings = listingsOf(course);
  const home = homeListing(course);

  return (
    <>
      <header className="shrink-0 border-b border-line bg-surface px-5 pt-4 pb-3.5">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="tnum text-[13px] font-medium text-muted">{course.fullCode}</span>
              {course.exchangeEligible ? <Badge tone="ok">Open to exchange students</Badge> : <Badge>Not open to exchange students</Badge>}
              {isEnglish(course) && <Badge tone="primary">English</Badge>}
              {course.cancelled && <Badge tone="danger">Cancelled</Badge>}
            </div>
            <h2 id="detail-title" className="mt-1.5 text-lg leading-snug font-semibold text-balance text-fg" data-testid="detail-title">
              {course.name}
            </h2>
            {course.subtitle && <p className="mt-0.5 text-[13px] text-muted">{course.subtitle}</p>}
            <p className="mt-1 text-[13px] text-muted">
              {[course.professor, `${course.credits} ${course.credits === 1 ? 'credit' : 'credits'}`, home.department].filter(Boolean).join(' · ')}
            </p>
          </div>
          <IconButton label="Close course details" onClick={onClose} data-testid="detail-close" className="-mt-1 -mr-2">
            <X aria-hidden className="size-4.5" />
          </IconButton>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            variant={onCalendar ? 'soft' : 'primary'}
            aria-pressed={onCalendar}
            data-testid="detail-calendar"
            icon={onCalendar ? <CalendarCheck aria-hidden className="size-4" /> : <CalendarPlus aria-hidden className="size-4" />}
            onClick={() => toggleCalendar(course)}
          >
            {onCalendar ? 'On calendar' : 'Add to calendar'}
          </Button>
          <Button
            aria-pressed={saved}
            data-testid="detail-save"
            icon={<Bookmark aria-hidden className="size-4" fill={saved ? 'currentColor' : 'none'} />}
            onClick={() => toggleSaved(course)}
          >
            {saved ? 'Saved' : 'Save'}
          </Button>
          {syllabus && (
            <a
              href={buildUrl('/api/syllabus', { ...courseRef(course), category: course.category, file: course.syllabusFileId ?? '' })}
              target="_blank"
              rel="noreferrer"
              data-testid="detail-syllabus"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 text-[13px] text-fg transition-colors hover:bg-raised"
            >
              Syllabus
              <ExternalLink aria-hidden className="size-3.5 text-subtle" />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          )}
        </div>
        {syllabus && course.syllabusFileId && <SyllabusFile fileId={course.syllabusFileId} />}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto bg-surface">
        {clashes.length > 0 && (
          <div className="flex items-start gap-2.5 border-b border-warn-line bg-warn-soft px-5 py-2.5 text-[13px]" role="status" data-testid="detail-clash">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
            <div className="min-w-0">
              <p className="font-medium text-fg">{onCalendar ? 'Clashes with another course on your calendar' : 'Would clash with your calendar'}</p>
              <ul className="mt-0.5 text-muted">
                {clashes.map((other) => (
                  <li key={other.id}>
                    {other.name} <span className="tnum">({other.fullCode})</span> —{' '}
                    <span className="tnum">
                      {findOverlaps(course, other)
                        .map((o) => formatMeeting(o))
                        .join(', ')}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        <section className="px-5 py-4" data-testid="detail-schedule">
          <h3 className="mb-2.5 text-[11px] font-semibold tracking-[0.06em] text-subtle uppercase">Schedule</h3>
          <Schedule course={course} />
          <ChangedNote course={course} />
        </section>

        <Section title="Details">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
            <Fact label="Credits">
              <span className="tnum">{course.credits}</span>
              {course.hours != null && <span className="text-subtle"> · {course.hours} h / week</span>}
            </Fact>
            <Fact label="Professor">{course.professor ?? dash}</Fact>
            <Fact label="Language">{course.language ?? <span className="text-muted">Not stated (usually Korean)</span>}</Fact>
            <Fact label="Course type">{home.courseType ?? dash}</Fact>
            <Fact label="Grade">{gradeText(home.grade)}</Fact>
            <Fact label="Campus">{course.campus ?? dash}</Fact>
            <Fact label="Delivery">{course.delivery ?? dash}</Fact>
            <Fact label="Evaluation">{course.evaluation ?? dash}</Fact>
            <Fact label="Session">{course.session ?? dash}</Fact>
            <Fact label="Category">{category || dash}</Fact>
            <Fact label="Term">{course.termName || `${course.year}-${course.semester}`}</Fact>
            <Fact label="Exchange students">{course.exchangeEligible ? 'May enrol' : 'May not enrol'}</Fact>
          </dl>
        </Section>

        <Section title={listings.length > 1 ? `Listed in ${listings.length} departments` : 'Department'} testId="detail-listings">
          <div className="overflow-x-auto rounded-md border border-line">
            <table className="w-full border-collapse">
              <thead className="bg-raised">
                <tr>
                  <th className={th}>Department</th>
                  <th className={th}>Course type</th>
                  <th className={th}>Grade</th>
                </tr>
              </thead>
              <tbody>
                {listings.map((l, i) => (
                  <tr key={`${l.departmentCode}-${i}`} className="border-t border-line">
                    <td className={td}>{l.department || dash}</td>
                    <td className={td}>{l.courseType ?? dash}</td>
                    <td className={cx(td, 'tnum')}>{gradeText(l.grade)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Notes course={course} />
        <Description course={course} />
        <Mileage course={course} />
        {course.equivalentCode && <Equivalents course={course} />}
      </div>
    </>
  );
}

/** Course detail drawer. It covers the results area; on wide screens the plan stays visible next to it. */
export function CourseDetail() {
  const course = useApp((s) => s.detail);
  const openDetail = useApp((s) => s.openDetail);
  const panelRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const open = course !== null;

  useEffect(() => {
    if (!open) return;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) useApp.getState().openDetail(null);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const target = returnFocus.current;
      if (target?.isConnected) target.focus({ preventScroll: true });
    };
  }, [open]);

  if (!course) return null;
  return (
    <div className="fixed top-(--header-h) bottom-0 left-0 z-40 flex justify-end right-0 plan:right-(--plan-w)">
      <div className="absolute inset-0 bg-scrim" aria-hidden onClick={() => openDetail(null)} data-testid="detail-scrim" />
      <div
        ref={panelRef}
        role="dialog"
        aria-labelledby="detail-title"
        tabIndex={-1}
        data-testid="course-detail"
        className="drawer-in relative flex h-full w-full max-w-[860px] flex-col border-l border-line bg-surface shadow-pop outline-none"
      >
        <DetailBody key={course.id} course={course} onClose={() => openDetail(null)} />
      </div>
    </div>
  );
}
