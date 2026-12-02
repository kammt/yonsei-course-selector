import { expect, type Locator, type Page } from '@playwright/test';
import { english, mockApi, seedTerm, type MockApi, type MockOptions } from './mock-api';
import type { Course } from '../../shared/types';

/** Courses the default client filters show: exchange-eligible, Graduate Programs (s3), not cancelled. */
export const defaultVisible = (c: Course): boolean => c.exchangeEligible && c.category === 's3' && !c.cancelled;
export const DEFAULT_COUNT = english.courses.filter(defaultVisible).length;
export const TOTAL = english.courses.length;

/** Two graduate courses that both meet Tue periods 1–3, and one that clashes with neither. */
export const CLASH_A = 'ISF6148-01-00';
export const CLASH_B = 'ISF6145-01-00';
export const FREE = 'ISM6018-01-00'; // Mon 4–6
export const OTHER = 'ISM6011-01-00'; // Thu 7–9

/** Open the app on 2026 / 2nd semester with the mocked API and wait for the first rows. */
export async function openApp(page: Page, options: MockOptions = {}, state: Record<string, unknown> = {}): Promise<MockApi> {
  const api = await mockApi(page, options);
  await seedTerm(page, state);
  await page.goto('/');
  await expect(page.getByTestId('course-row').first()).toBeVisible();
  return api;
}

export const row = (page: Page, fullCode: string): Locator => page.locator(`[data-testid="course-row"][data-course-id$="-${fullCode}"]`);
export const savedItem = (page: Page, fullCode: string): Locator => page.locator(`[data-testid="saved-item"][data-course-id$="-${fullCode}"]`);
export const block = (page: Page, fullCode: string): Locator => page.locator(`[data-testid="calendar-block"][data-course-id$="-${fullCode}"]`);

export async function expectCount(page: Page, shown: number, total: number): Promise<void> {
  await expect(page.getByTestId('result-count')).toHaveText(
    `${shown.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} ${total === 1 ? 'course' : 'courses'}`,
  );
}

export const addToCalendar = (page: Page, fullCode: string) => row(page, fullCode).getByTestId('calendar-course').click();
export const save = (page: Page, fullCode: string) => row(page, fullCode).getByTestId('save-course').click();

/** The page itself must never scroll sideways; wide content scrolls inside its own container. */
export async function expectNoPageScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}
