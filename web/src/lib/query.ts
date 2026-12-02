import type { CourseQuery, SearchMode, Term } from '../types';
import type { BrowseParams, KeywordParams } from './storage';

export const MIN_KEYWORD_LENGTH = 2;

/** "" and Yonsei's "%" both mean "all" and are simply left out. */
const value = (v: string | undefined): string | undefined => {
  const t = v?.trim();
  return t && t !== '%' ? t : undefined;
};

export function canSubmitBrowse(params: BrowseParams): boolean {
  return value(params.category) !== undefined;
}

/** Keyword types (professor, course overview) for which Yonsei rejects digits; the server answers 400 for them. */
const NO_DIGITS = new Set(['3', '6']);

/** Why this keyword cannot be searched for, or null when it can (nothing typed yet is not a problem to report). */
export function keywordProblem(params: KeywordParams): string | null {
  const keyword = params.keyword.trim();
  if (keyword === '') return null;
  if (keyword.length < MIN_KEYWORD_LENGTH) return `Enter at least ${MIN_KEYWORD_LENGTH} characters.`;
  if (NO_DIGITS.has(params.keywordType) && /\d/.test(keyword)) return 'Yonsei does not accept digits for this kind of search.';
  return null;
}

export function canSubmitKeyword(params: KeywordParams): boolean {
  return params.keyword.trim() !== '' && params.keywordType !== '' && keywordProblem(params) === null;
}

/**
 * The query to run for the current mode, or null when the mode needs a search
 * that has not been submitted yet (browse / keyword).
 */
export function buildQuery(
  mode: SearchMode,
  term: Term,
  submitted: { browse: BrowseParams | null; keyword: KeywordParams | null },
): CourseQuery | null {
  const base = { mode, year: term.year, semester: term.semester };
  if (mode === 'english' || mode === 'online') return base;
  if (mode === 'browse') {
    const b = submitted.browse;
    if (!b || !canSubmitBrowse(b)) return null;
    const query: CourseQuery = { ...base, category: b.category };
    for (const key of ['college', 'department', 'grade', 'credits', 'campus', 'totalSearch'] as const) {
      const v = value(b[key]);
      if (v !== undefined) query[key] = v;
    }
    return query;
  }
  const k = submitted.keyword;
  if (!k || !canSubmitKeyword(k)) return null;
  return { ...base, keywordType: k.keywordType, keyword: k.keyword.trim() };
}

export function queryParams(query: CourseQuery): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, v] of Object.entries(query)) if (typeof v === 'string' && v !== '') out[key] = v;
  return out;
}
