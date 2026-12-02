import type { CodeItem, Term } from '../types';

const SEMESTER_FALLBACK: Record<string, string> = {
  '10': '1st Semester',
  '11': 'Summer Semester',
  '20': '2nd Semester',
  '21': 'Winter Semester',
};

export const termKey = (term: Pick<Term, 'year' | 'semester'>): string => `${term.year}-${term.semester}`;

export function parseTermKey(key: string): Term | null {
  const m = /^(\d{4})-(\w+)$/.exec(key);
  return m ? { year: m[1], semester: m[2] } : null;
}

export function semesterLabel(code: string, semesters?: CodeItem[]): string {
  return semesters?.find((s) => s.code === code)?.name ?? SEMESTER_FALLBACK[code] ?? `Semester ${code}`;
}

export function termLabel(term: Pick<Term, 'year' | 'semester'>, semesters?: CodeItem[]): string {
  return `${term.year} ${semesterLabel(term.semester, semesters)}`;
}

/** The regular (1st/2nd) semesters before `term`, most recent first. */
export function previousTerms(term: Term, count = 2): Term[] {
  let year = Number(term.year);
  let semester = term.semester;
  const out: Term[] = [];
  if (!Number.isFinite(year)) return out;
  while (out.length < count) {
    if (semester === '20' || semester === '21') {
      // 2nd → 1st of the same year; winter → 2nd of the same year
      semester = semester === '21' ? '20' : '10';
    } else if (semester === '11') {
      semester = '10';
    } else {
      semester = '20';
      year -= 1;
    }
    out.push({ year: String(year), semester });
  }
  return out;
}

/** Years offered in the term selector: the upcoming one back to several years ago. */
export function yearOptions(defaultYear: string, selectedYear?: string, span = 8): string[] {
  const top = Number(defaultYear) || new Date().getFullYear();
  const years = new Set<string>();
  for (let y = top; y > top - span; y--) years.add(String(y));
  if (selectedYear) years.add(selectedYear);
  return [...years].sort((a, b) => Number(b) - Number(a));
}
