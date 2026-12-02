import type { Course, Listing } from '../types';

const byFullCode = (a: Course, b: Course): number => (a.fullCode < b.fullCode ? -1 : a.fullCode > b.fullCode ? 1 : 0);

/**
 * Merges a batch of the course stream into the loaded courses. A batch can
 * repeat a course that was sent before (it gained department listings since):
 * the later version replaces the earlier one. The result is ordered by full
 * code, like the server's complete response.
 */
export function mergeCourses(current: Course[], batch: Course[]): Course[] {
  if (batch.length === 0) return current;
  const byId = new Map<string, Course>();
  for (const course of current) byId.set(course.id, course);
  for (const course of batch) if (course) byId.set(course.id, course);
  return [...byId.values()].sort(byFullCode);
}

/**
 * Yonsei lists most courses that exchange students may take a second time under
 * a "Study Abroad Course …" pseudo-department, and often returns that listing
 * first. It says nothing about where the course belongs.
 */
const STUDY_ABROAD = /^study abroad course\b/i;

const ordered = new WeakMap<Course, Listing[]>();

/** Every department listing of a course, its home department first. */
export function listingsOf(course: Course): Listing[] {
  let listings = ordered.get(course);
  if (!listings) {
    const all: Listing[] =
      course.listings.length > 0
        ? course.listings
        : [{ departmentCode: course.departmentCode, department: course.department, courseType: course.courseType, grade: course.grade }];
    const home = all.findIndex((listing) => !STUDY_ABROAD.test(listing.department));
    listings = home > 0 ? [all[home], ...all.slice(0, home), ...all.slice(home + 1)] : all;
    ordered.set(course, listings);
  }
  return listings;
}

/**
 * The listing shown as "the" department of a course: the first one that is not
 * a "Study Abroad Course …" listing (or the first one if there is no other).
 */
export const homeListing = (course: Course): Listing => listingsOf(course)[0];

const VOWEL = /[aeiouy]/i;
/** Consonant groups an English syllable can start with. */
const ONSET = /^(?:[bcfgp][lr]|[dtw]r|s[cklmnpqtw]|tw|[cgpstw]h|s[ct]r|sp[lr]|[st]hr|sch)$/i;
const LETTERS = /^\p{L}+$/u;

/**
 * Adds invisible break opportunities (soft hyphens) to long words, at syllable
 * starts and never closer than three letters to either end. Narrow boxes
 * (calendar blocks) can then wrap "Transformation" as "Transfor-mation"
 * instead of cutting it off after an arbitrary letter.
 */
export function softHyphenate(text: string, minLength = 9): string {
  return text
    .split(/(\s+|[-/])/)
    .map((word) => {
      if (word.length < minLength || !LETTERS.test(word)) return word;
      const breaks = new Set<number>();
      for (let end = 1; end < word.length; end++) {
        // `end` is a vowel right after a consonant: the syllable starts with the
        // longest consonant group before it that can start one ("in-tro", "trans-for").
        if (!VOWEL.test(word[end]) || VOWEL.test(word[end - 1])) continue;
        let at = end - 1;
        while (at > 1 && end - at < 3 && !VOWEL.test(word[at - 1]) && ONSET.test(word.slice(at - 1, end))) at--;
        if (at >= 3 && word.length - at >= 3) breaks.add(at);
      }
      return [...word].map((letter, i) => (breaks.has(i) ? `\u00ad${letter}` : letter)).join('');
    })
    .join('');
}
