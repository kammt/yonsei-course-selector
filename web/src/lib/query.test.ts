import { describe, expect, it } from 'vitest';
import { buildQuery, canSubmitKeyword, keywordProblem, queryParams } from './query';
import { DEFAULT_BROWSE } from './storage';

const term = { year: '2026', semester: '20' };
const none = { browse: null, keyword: null };

describe('buildQuery', () => {
  it('needs nothing but the term for the "all English / all online" modes', () => {
    expect(buildQuery('english', term, none)).toEqual({ mode: 'english', year: '2026', semester: '20' });
    expect(buildQuery('online', term, none)).toEqual({ mode: 'online', year: '2026', semester: '20' });
  });

  it('requires a submitted category for browse and drops empty / "%" values', () => {
    expect(buildQuery('browse', term, none)).toBeNull();
    expect(buildQuery('browse', term, { browse: { ...DEFAULT_BROWSE }, keyword: null })).toBeNull();
    const browse = { ...DEFAULT_BROWSE, category: 's3', college: 's3201', grade: '%', credits: '3', totalSearch: '  korea ' };
    expect(buildQuery('browse', term, { browse, keyword: null })).toEqual({
      mode: 'browse',
      year: '2026',
      semester: '20',
      category: 's3',
      college: 's3201',
      credits: '3',
      totalSearch: 'korea',
    });
  });

  it('requires a keyword of at least two characters', () => {
    expect(buildQuery('keyword', term, { browse: null, keyword: { keywordType: '3', keyword: ' k ' } })).toBeNull();
    expect(buildQuery('keyword', term, { browse: null, keyword: { keywordType: '3', keyword: ' kim ' } })).toEqual({
      mode: 'keyword',
      year: '2026',
      semester: '20',
      keywordType: '3',
      keyword: 'kim',
    });
  });

  it('rejects digits where Yonsei rejects them: professor and course overview', () => {
    expect(keywordProblem({ keywordType: '3', keyword: '' })).toBeNull();
    expect(keywordProblem({ keywordType: '3', keyword: 'k' })).toBe('Enter at least 2 characters.');
    expect(keywordProblem({ keywordType: '3', keyword: 'kim2' })).toBe('Yonsei does not accept digits for this kind of search.');
    expect(keywordProblem({ keywordType: '6', keyword: 'web 2.0' })).not.toBeNull();
    expect(keywordProblem({ keywordType: '1', keyword: 'ISM6018' })).toBeNull();
    expect(canSubmitKeyword({ keywordType: '3', keyword: 'kim2' })).toBe(false);
    expect(canSubmitKeyword({ keywordType: '3', keyword: '' })).toBe(false);
    expect(canSubmitKeyword({ keywordType: '1', keyword: 'ISM6018' })).toBe(true);
  });

  it('serialises to query parameters', () => {
    expect(queryParams({ mode: 'english', year: '2026', semester: '20', refresh: '1', campus: '' })).toEqual({
      mode: 'english',
      year: '2026',
      semester: '20',
      refresh: '1',
    });
  });
});
