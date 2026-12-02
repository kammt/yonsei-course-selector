import { describe, expect, it } from 'vitest';
import { homeListing, listingsOf, mergeCourses, softHyphenate } from './courses';
import { makeCourse } from './testing';

const ABROAD = { departmentCode: '4002', department: 'Study Abroad Course Graduate', courseType: null, grade: '0' };
const GSIS = { departmentCode: '7001', department: 'Graduate School of International Studies', courseType: 'Major Elective', grade: '0' };
const ECON = { departmentCode: '7002', department: 'Graduate School Economics', courseType: 'Major Required', grade: '1' };

describe('mergeCourses', () => {
  it('adds new courses and keeps the list ordered by full code', () => {
    const b = makeCourse({ code: 'BBB1000' });
    const a = makeCourse({ code: 'AAA1000' });
    const c = makeCourse({ code: 'CCC1000' });
    const first = mergeCourses([], [b]);
    const second = mergeCourses(first, [c, a]);
    expect(second.map((x) => x.code)).toEqual(['AAA1000', 'BBB1000', 'CCC1000']);
    expect(first.map((x) => x.code)).toEqual(['BBB1000']); // the input is not changed
  });

  it('replaces a course that is sent again with more listings', () => {
    const early = makeCourse({ code: 'AAA1000', listings: [ABROAD] });
    const other = makeCourse({ code: 'BBB1000' });
    const late = { ...early, listings: [ABROAD, GSIS] };
    const merged = mergeCourses([early, other], [late]);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toBe(late);
    expect(merged[1]).toBe(other);
  });

  it('returns the same array for an empty batch', () => {
    const current = [makeCourse()];
    expect(mergeCourses(current, [])).toBe(current);
  });
});

describe('homeListing / listingsOf', () => {
  it('prefers the first listing that is not a "Study Abroad Course" one', () => {
    const course = makeCourse({ department: ABROAD.department, listings: [ABROAD, GSIS, ECON] });
    expect(homeListing(course)).toEqual(GSIS);
    expect(listingsOf(course)).toEqual([GSIS, ABROAD, ECON]);
    expect(course.listings).toEqual([ABROAD, GSIS, ECON]); // the course itself is untouched
  });

  it('keeps Yonsei’s order when the first listing already is a real department', () => {
    const course = makeCourse({ listings: [ECON, ABROAD, GSIS] });
    expect(listingsOf(course)).toEqual([ECON, ABROAD, GSIS]);
  });

  it('falls back to the study-abroad listing when there is no other', () => {
    const undergraduate = { ...ABROAD, departmentCode: '4001', department: 'Study Abroad Course Undergraduate' };
    const course = makeCourse({ listings: [ABROAD, undergraduate] });
    expect(homeListing(course)).toEqual(ABROAD);
  });

  it('uses the primary fields when a course has no listings', () => {
    const course = makeCourse({ department: 'Somewhere', departmentCode: '1', courseType: 'ME', grade: '3', listings: [] });
    expect(listingsOf(course)).toEqual([{ departmentCode: '1', department: 'Somewhere', courseType: 'ME', grade: '3' }]);
  });
});

describe('softHyphenate', () => {
  const parts = (text: string) => softHyphenate(text).split('­');

  it('offers breaks inside long words, never closer than three letters to an end', () => {
    expect(parts('Transformation')).toEqual(['Trans', 'for', 'ma', 'tion']);
    expect(parts('REGIONALIZATION')).toEqual(['REGIO', 'NA', 'LI', 'ZA', 'TION']);
    expect(parts('INTRODUCTION')).toEqual(['INTRO', 'DUC', 'TION']);
    expect(parts('Application')).toEqual(['Appli', 'ca', 'tion']);
    expect(parts('ARCHITECTURAL')).toEqual(['ARCHI', 'TEC', 'TU', 'RAL']);
    expect(parts('Administration')).toEqual(['Admi', 'ni', 'stra', 'tion']);
    for (const word of ['Entrepreneurship', 'MACROECONOMICS', 'Communication', 'Sustainability', 'INTERNATIONAL']) {
      const pieces = parts(word);
      expect(pieces.length).toBeGreaterThan(1);
      expect(pieces.join('')).toBe(word);
      expect(pieces[0].length).toBeGreaterThanOrEqual(3);
      expect(pieces.at(-1)!.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('leaves short words, codes, numbers and other scripts alone', () => {
    for (const text of ['Global', 'Seminar in Law', 'ISF6145', 'COVID-19', '국제관계와 세계정치의 이해', 'AI & Society 2026']) {
      expect(softHyphenate(text)).toBe(text);
    }
  });

  it('keeps the words of a title apart', () => {
    expect(softHyphenate('Digital Transformation and Sustainability').replaceAll('­', '')).toBe('Digital Transformation and Sustainability');
    expect(softHyphenate('Socio-Economic Development')).toContain('Socio-Eco');
  });
});
