import { describe, expect, it } from 'vitest';
import {
  HttpError,
  isRefresh,
  paramsFromSearch,
  parseCollegesQuery,
  parseCourseQuery,
  parseCourseRef,
  parseDepartmentsQuery,
  parseDescriptionQuery,
  parseEquivalentsQuery,
  parseFileId,
  parseTerm,
} from '../src/validate.ts';

const q = (search: string) => paramsFromSearch(new URLSearchParams(search));

function expect400(fn: () => unknown, message: RegExp) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(400);
    expect((error as HttpError).message).toMatch(message);
    return;
  }
  throw new Error('expected a 400');
}

describe('term validation', () => {
  it('accepts a 4-digit year and a known semester', () => {
    expect(parseTerm(q('year=2026&semester=20'))).toEqual({ year: '2026', semester: '20' });
    for (const semester of ['10', '11', '20', '21']) expect(parseTerm(q(`year=2027&semester=${semester}`)).semester).toBe(semester);
  });

  it('rejects everything else', () => {
    expect400(() => parseTerm(q('semester=20')), /year/);
    expect400(() => parseTerm(q('year=26&semester=20')), /year/);
    expect400(() => parseTerm(q('year=20266&semester=20')), /year/);
    expect400(() => parseTerm(q('year=abcd&semester=20')), /year/);
    expect400(() => parseTerm(q('year=2026')), /semester/);
    expect400(() => parseTerm(q('year=2026&semester=30')), /semester/);
    expect400(() => parseTerm(q('year=2026&semester=2')), /semester/);
  });
});

describe('course query validation', () => {
  it('requires a known mode', () => {
    expect400(() => parseCourseQuery(q('year=2026&semester=20')), /mode/);
    expect400(() => parseCourseQuery(q('mode=everything&year=2026&semester=20')), /mode/);
  });

  it('validates the term in every mode', () => {
    for (const mode of ['english', 'online', 'browse', 'keyword']) {
      expect400(() => parseCourseQuery(q(`mode=${mode}&year=x&semester=20&category=s3&keywordType=2&keyword=abc`)), /year/);
      expect400(() => parseCourseQuery(q(`mode=${mode}&year=2026&semester=99&category=s3&keywordType=2&keyword=abc`)), /semester/);
    }
  });

  it('english/online ignore every other filter', () => {
    const query = parseCourseQuery(q('mode=english&year=2026&semester=20&category=s3&keyword=zzz&grade=3'));
    expect(query).toEqual({
      mode: 'english',
      year: '2026',
      semester: '20',
      category: '',
      college: '',
      department: '',
      grade: '',
      credits: '',
      campus: '',
      totalSearch: '',
      keywordType: '',
      keyword: '',
    });
    expect(parseCourseQuery(q('mode=online&year=2026&semester=20')).mode).toBe('online');
  });

  it('browse requires a category', () => {
    expect400(() => parseCourseQuery(q('mode=browse&year=2026&semester=20')), /category/);
    expect400(() => parseCourseQuery(q('mode=browse&year=2026&semester=20&category=')), /category/);
    expect400(() => parseCourseQuery(q('mode=browse&year=2026&semester=20&category=s3;drop')), /category/);
  });

  it('browse normalises "all" filters to empty', () => {
    const query = parseCourseQuery(q('mode=browse&year=2026&semester=20&category=s3&grade=%25&credits=%25&campus=&college=s3201'));
    expect(query).toMatchObject({ category: 's3', college: 's3201', department: '', grade: '', credits: '', campus: '' });
    expect(parseCourseQuery(q('mode=browse&year=2026&semester=20&category=s3&grade=%&credits=%')).grade).toBe('');
  });

  it('browse accepts concrete filters', () => {
    const query = parseCourseQuery(
      q('mode=browse&year=2026&semester=20&category=s1&college=s1125&department=1012&grade=3&credits=*&campus=S&totalSearch=%20music%20'),
    );
    expect(query).toMatchObject({ college: 's1125', department: '1012', grade: '3', credits: '*', campus: 'S', totalSearch: 'music' });
  });

  it('browse rejects malformed filters', () => {
    const base = 'mode=browse&year=2026&semester=20&category=s1';
    expect400(() => parseCourseQuery(q(`${base}&department=1012`)), /college/);
    expect400(() => parseCourseQuery(q(`${base}&grade=12`)), /grade/);
    expect400(() => parseCourseQuery(q(`${base}&credits=abc`)), /credits/);
    expect400(() => parseCourseQuery(q(`${base}&campus=S/G`)), /campus/);
    expect400(() => parseCourseQuery(q(`${base}&college=s11%2025`)), /college/);
    expect400(() => parseCourseQuery(q(`${base}&totalSearch=${'x'.repeat(101)}`)), /totalSearch/);
  });

  it('keyword requires a keyword type and at least 2 characters', () => {
    const base = 'mode=keyword&year=2026&semester=20';
    expect400(() => parseCourseQuery(q(`${base}&keyword=economics`)), /keywordType/);
    expect400(() => parseCourseQuery(q(`${base}&keywordType=9&keyword=economics`)), /keywordType/);
    expect400(() => parseCourseQuery(q(`${base}&keywordType=2`)), /keyword/);
    expect400(() => parseCourseQuery(q(`${base}&keywordType=2&keyword=a`)), /at least 2/);
    expect400(() => parseCourseQuery(q(`${base}&keywordType=2&keyword=%20a%20`)), /at least 2/);
    expect(parseCourseQuery(q(`${base}&keywordType=2&keyword=%20ab%20`))).toMatchObject({ keywordType: '2', keyword: 'ab' });
    expect(parseCourseQuery(q(`${base}&keywordType=3&keyword=%EA%B9%80%EC%B2%A0`)).keyword).toBe('김철');
  });

  it('keyword rejects digits where Yonsei does', () => {
    const base = 'mode=keyword&year=2026&semester=20';
    expect(parseCourseQuery(q(`${base}&keywordType=1&keyword=CLC3101`)).keyword).toBe('CLC3101');
    expect(parseCourseQuery(q(`${base}&keywordType=4&keyword=Tue8`)).keyword).toBe('Tue8');
    expect400(() => parseCourseQuery(q(`${base}&keywordType=3&keyword=Kim2`)), /digits/);
    expect400(() => parseCourseQuery(q(`${base}&keywordType=6&keyword=web3`)), /digits/);
  });
});

describe('list and detail queries', () => {
  it('colleges need a category, departments also a college', () => {
    expect(parseCollegesQuery(q('year=2026&semester=20&category=s3'))).toEqual({ year: '2026', semester: '20', category: 's3' });
    expect400(() => parseCollegesQuery(q('year=2026&semester=20')), /category/);
    expect(parseDepartmentsQuery(q('year=2026&semester=20&category=s3&college=s3201')).college).toBe('s3201');
    expect400(() => parseDepartmentsQuery(q('year=2026&semester=20&category=s3')), /college/);
    expect400(() => parseDepartmentsQuery(q('year=2026&semester=20&category=s3&college=%25')), /college/);
  });

  it('parses a course reference', () => {
    expect(parseCourseRef(q('year=2026&semester=20&sysinst=H1&code=CLC3101&section=01&lab=00'))).toEqual({
      year: '2026',
      semester: '20',
      sysinst: 'H1',
      code: 'CLC3101',
      section: '01',
      lab: '00',
    });
    const base = 'year=2026&semester=20&sysinst=H1&code=CLC3101&section=01&lab=00';
    for (const missing of ['year', 'semester', 'sysinst', 'code', 'section', 'lab']) {
      const search = base
        .split('&')
        .filter((pair) => !pair.startsWith(`${missing}=`))
        .join('&');
      expect400(() => parseCourseRef(q(search)), new RegExp(missing));
    }
    expect400(() => parseCourseRef(q(base.replace('CLC3101', 'CLC%273101'))), /code/);
  });

  it('parses description and equivalents queries', () => {
    expect(parseDescriptionQuery(q('year=2026&semester=20&sysinst=H1&code=CLC3101&name=THE%20BRITISH%20INVASION'))).toEqual({
      year: '2026',
      semester: '20',
      sysinst: 'H1',
      code: 'CLC3101',
      name: 'THE BRITISH INVASION',
    });
    expect(parseDescriptionQuery(q('year=2026&semester=20&sysinst=H1&code=CLC3101')).name).toBe('');
    expect400(() => parseDescriptionQuery(q('year=2026&semester=20&code=CLC3101')), /sysinst/);
    expect(parseEquivalentsQuery(q('sysinst=H1&code=CLC3101&equivalentCode=K00674'))).toEqual({
      sysinst: 'H1',
      code: 'CLC3101',
      equivalentCode: 'K00674',
    });
    expect(parseEquivalentsQuery(q('sysinst=H1&code=CLC3101')).equivalentCode).toBe('');
    expect400(() => parseEquivalentsQuery(q('sysinst=H1&code=CLC3101&equivalentCode=K0%200674')), /equivalentCode/);
    expect400(() => parseEquivalentsQuery(q('code=CLC3101&equivalentCode=K00674')), /sysinst/);
  });

  it('parses the id of an uploaded file', () => {
    expect(parseFileId(q('id=9cb8fbe11be6469b9121f65a440f0946'))).toBe('9cb8fbe11be6469b9121f65a440f0946');
    expect(parseFileId(q('file=9cb8fbe11be6469b9121f65a440f0946'), 'file')).toBe('9cb8fbe11be6469b9121f65a440f0946');
    expect400(() => parseFileId(q('')), /id/);
    expect400(() => parseFileId(q('id=short')), /id/);
    expect400(() => parseFileId(q('id=9cb8fbe11be6469b%2F..%2F65a440f0946')), /id/);
    expect400(() => parseFileId(q('id=https%3A%2F%2Fexample.com%2Fsome%2Ffile')), /id/);
  });

  it('reads refresh=1 and takes the first of repeated parameters', () => {
    expect(isRefresh(q('refresh=1'))).toBe(true);
    expect(isRefresh(q('refresh=0'))).toBe(false);
    expect(isRefresh(q(''))).toBe(false);
    expect(q('year=2026&year=1999').year).toBe('2026');
  });
});
