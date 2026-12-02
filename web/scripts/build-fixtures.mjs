// Converts the raw Yonsei responses recorded in docs/yonsei-api-samples/ into
// fixtures in the contract shape of shared/types.ts (web/e2e/fixtures/*.json).
// The e2e tests mock /api/** with these. Run: `npm --prefix web run fixtures`.
//
// The time parser below is a deliberately simple stand-in for the real one in
// the backend; it only has to be good enough for fixtures.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SAMPLES = path.resolve(here, '../../docs/yonsei-api-samples');
const OUT = path.resolve(here, '../e2e/fixtures');

const read = (name) => JSON.parse(fs.readFileSync(path.join(SAMPLES, name), 'utf8'));
const write = (name, data) => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, name), JSON.stringify(data, null, 1) + '\n');
  console.log(`${name}`);
};

// ───────────────────────────── time / room parsing ─────────────────────────────

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Split into top-level groups: [{ text, parenthesized, segment }] */
function splitGroups(text) {
  const groups = [];
  let depth = 0;
  let segment = 0;
  let current = '';
  let parenthesized = false;
  const flush = () => {
    if (current.trim()) groups.push({ text: current.trim(), parenthesized, segment });
    current = '';
  };
  for (const ch of text ?? '') {
    if (ch === '(') {
      if (depth === 0) {
        flush();
        parenthesized = true;
      } else current += ch;
      depth++;
    } else if (ch === ')') {
      depth = Math.max(0, depth - 1);
      if (depth === 0) {
        flush();
        parenthesized = false;
      } else current += ch;
    } else if (ch === '/' && depth === 0) {
      flush();
      segment++;
    } else current += ch;
  }
  flush();
  return groups;
}

export function parseMeetings(timeText, roomText) {
  const timeGroups = splitGroups(timeText);
  const roomGroups = splitGroups(roomText);
  const sameShape =
    timeGroups.length === roomGroups.length &&
    timeGroups.every((g, i) => g.parenthesized === roomGroups[i].parenthesized);
  const plainSegments = (roomText ?? '').split('/').map((s) => s.trim());

  const meetings = [];
  timeGroups.forEach((group, index) => {
    let room = null;
    if (sameShape) room = roomGroups[index].text;
    else if (roomGroups.length === 1) room = roomGroups[0].text;
    else if (plainSegments[group.segment] && !/[()]/.test(plainSegments[group.segment])) {
      room = plainSegments[group.segment];
    }

    const byDay = new Map();
    let day = -1;
    for (const token of group.text.split(',')) {
      const m = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)?\s*(-?\d+)$/.exec(token.trim());
      if (!m) continue;
      if (m[1]) day = DAYS.indexOf(m[1]);
      if (day < 0) continue;
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push(Number(m[2]));
    }
    for (const [d, periods] of byDay) {
      periods.sort((a, b) => a - b);
      let run = [];
      const pushRun = () => {
        if (!run.length) return;
        meetings.push({
          day: d,
          periods: run,
          start: (8 + run[0]) * 60,
          end: (8 + run[run.length - 1]) * 60 + 50,
          room: room || null,
          parenthesized: group.parenthesized,
        });
        run = [];
      };
      for (const p of periods) {
        if (run.length && p !== run[run.length - 1] + 1) pushRun();
        if (!run.includes(p)) run.push(p);
      }
      pushRun();
    }
  });
  meetings.sort((a, b) => a.day - b.day || a.start - b.start);
  return meetings;
}

// ───────────────────────────────── courses ─────────────────────────────────

const str = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());

function toCourses(rows) {
  const byId = new Map();
  for (const r of rows) {
    const id = `${r.syy}-${r.smtDivCd}-${r.subjtnb}-${r.corseDvclsNo}-${r.prctsCorseDvclsNo}`;
    const listing = {
      departmentCode: String(r.estblDeprtCd ?? ''),
      department: String(r.estblDeprtNm ?? ''),
      courseType: str(r.subsrtDivNm),
      grade: str(r.hy),
    };
    const existing = byId.get(id);
    if (existing) {
      if (!existing.listings.some((l) => l.departmentCode === listing.departmentCode)) {
        existing.listings.push(listing);
      }
      continue;
    }
    const timeText = r.lctreTimeNm ?? '';
    const roomText = r.lecrmNm ?? '';
    byId.set(id, {
      id,
      year: String(r.syy),
      semester: String(r.smtDivCd),
      termName: r.syySmtDivNm,
      sysinst: r.sysinstDivCd,
      category: r.campsBusnsCd,
      code: r.subjtnb,
      section: r.corseDvclsNo,
      lab: r.prctsCorseDvclsNo,
      fullCode: r.subjtnbCorsePrcts,
      name: r.subjtNm,
      subtitle: str(r.subjtSbtlNm),
      department: listing.department,
      departmentCode: listing.departmentCode,
      courseType: listing.courseType,
      grade: listing.grade,
      listings: [listing],
      campus: str(r.campsDivNm),
      credits: Number(r.cdt) || 0,
      hours: r.rcognHrs == null ? null : Number(r.rcognHrs),
      professor: str(r.cgprfNm),
      timeText,
      roomText,
      meetings: parseMeetings(timeText, roomText),
      notes: str(r.atntnMattrDesc),
      language: str(r.srclnLctreLangDivNm),
      exchangeEligible: r.excstPercpFg === '1',
      evaluation: str(r.gradeEvlMthdDivNm),
      delivery: str(r.subjtClNm),
      session: str(r.lessnSessnDivNm),
      cancelled: r.rmvlcYn === '1',
      equivalentCode: str(r.usubjtnb),
      changed: {
        time: r.subjtChngGudncDivCdTm === '1',
        room: r.subjtChngGudncDivCdPl === '1',
        professor: r.subjtChngGudncDivCdPr === '1',
      },
    });
  }
  return [...byId.values()];
}

const coursesResponse = (courses, extra = {}) => ({
  courses,
  truncated: false,
  fetchedAt: '2026-12-01T13:05:00.000Z',
  fromCache: false,
  upstreamRequests: 1,
  ...extra,
});

const codeItems = (rows) => rows.map((r) => ({ code: r.code, name: r.fullNm }));
const deptItems = (rows) => rows.map((r) => ({ code: r.deptCd, name: r.deptNm }));

// ─────────────────────────────── write fixtures ───────────────────────────────

write('meta.json', {
  defaultTerm: { year: '2027', semester: '10' },
  semesters: codeItems(read('smt.json').dsSmtDivCd),
  grades: codeItems(read('code_SLES0880.json').dsHyDivCd),
  credits: codeItems(read('code_SLES0890.json').dsCdt),
  campuses: codeItems(read('code_CSYS0220.json').dsCampsDivCd),
  keywordTypes: [
    { code: '1', name: 'Course code' },
    { code: '2', name: 'Course title' },
    { code: '3', name: 'Professor' },
    { code: '4', name: 'Class time' },
    { code: '5', name: 'English lecture' },
    { code: '6', name: 'Course overview' },
  ],
  features: { syllabus: true },
});

// The category list was not recorded; these are the names documented in docs/yonsei-api.md.
write('categories.json', {
  categories: [
    { code: 's1', name: 'Undergraduate Programs' },
    { code: 's3', name: 'Graduate Programs' },
    { code: 's7', name: 'Medicine' },
    { code: 's2', name: 'Undergraduate Programs (Mirae)' },
    { code: 's4', name: 'Graduate Programs (Mirae)' },
  ],
});
write('colleges.json', { colleges: deptItems(read('univ_s3_2026_20.json').dsUnivCd) });
write('departments.json', { departments: deptItems(read('facly_s1125.json').dsFaclyCd) });

const english = toCourses(read('s_eng_all.json').dsSles251);
write('courses-english.json', coursesResponse(english));
const browse = toCourses(read('s_abroad_ug.json').dsSles251);
write('courses-browse.json', coursesResponse(browse, { upstreamRequests: 4 }));

write('description.json', { description: read('d_desc.json')._METADATA_.result ?? '' });
write('notes.json', {
  notes: read('d_notes.json').dsSles261.map((n) => ({ marker: str(n.atntnMattrCd), text: n.atntnMattrDesc })),
});
write('equivalents.json', {
  courses: read('d_same.json').dsSles086.map((c) => ({ code: c.subjtnb, name: c.subjtNm, credits: c.cdt ?? null })),
});

const num = (v) => (v == null || v === '' ? null : Number(v));
const mileageResult = (r) => ({
  fullCode: r.subjtnbNo,
  name: r.subjtNm,
  professor: str(r.cgprfNm),
  timeText: str(r.lctreTimeNm),
  roomText: str(r.lecrmNm),
  campus: str(r.campsDivNm),
  credits: num(r.cdt),
  capacity: num(r.atnlcPercpCnt),
  applicants: num(r.cnt),
  majorQuota: str(r.mjrprPercpCnt),
  gradeQuotas: [1, 2, 3, 4, 5, 6].map((g) => num(r[`sy${g}PercpCnt`])),
  exchangeAllowed: r.excstPosblYn == null ? null : r.excstPosblYn === 'Y',
  maxBid: num(r.usePosblMaxMlgVal),
  minMileage: num(r.minMlg),
  maxMileage: num(r.maxMlg),
  avgMileage: num(r.avgMlg),
});
const recorded = mileageResult(read('d_mlg.json').dsSles251[0]);
// Only one term was recorded. Older terms get deterministic variations of it so the
// history table has something to show; the last term stays empty on purpose.
const variations = [
  null,
  { applicants: 41, minMileage: 14, avgMileage: 21.6, maxMileage: 36, exchangeAllowed: true, gradeQuotas: [0, 5, 8, 12, 0, 0] },
  { applicants: 29, minMileage: 6, avgMileage: 13.2, maxMileage: 30, capacity: 30, majorQuota: '20(Y)' },
  { applicants: 12, minMileage: 1, avgMileage: 4.5, maxMileage: 12 },
  { applicants: 33, minMileage: 9, avgMileage: 17.8, maxMileage: 36, exchangeAllowed: true },
];
write('mileage.json', {
  terms: read('d_mlgsmt.json').dsSyySmtDivCd.map((t, i) => ({
    year: t.syy,
    semester: t.smtDivCd,
    name: t.fullNm,
    results: i === 0 ? [recorded] : variations[i] ? [{ ...recorded, ...variations[i] }] : [],
  })),
});
write('mileage-ranks.json', {
  rows: read('d_mlgrank.json').dsSles440.map((r) => ({
    rank: r.mlgRank,
    mileage: num(r.mlgVal),
    major: str(r.mjsbjYn),
    appliedCourses: num(r.aplySubjcCnt),
    graduating: str(r.grdtnAplyYn),
    firstTime: str(r.fratlcYn),
    totalCreditsRatio: num(r.ttCmpsjCdtRto),
    lastTermCreditsRatio: num(r.jstbfSmtCmpsjCdtRto),
    totalCredits: str(r.ttCmpsjGrdtnCmpsjCdt),
    lastTermCredits: str(r.jstbfSmtCmpsjAtnlcPosblCdt),
    grade: str(r.hy),
    enrolled: str(r.mlgAppcsPrcesDivNm),
    remark: str(r.remrk),
  })),
});

console.log(`\n${english.length} English-mode courses, ${browse.length} browse-mode courses → ${OUT}`);
