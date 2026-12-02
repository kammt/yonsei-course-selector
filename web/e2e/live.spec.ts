// Opt-in: the real server, the built app and Yonsei's real data (see playwright.live.config.ts).
//   LIVE=1 npm run test:e2e:live
// It uses 2026 / 2nd semester, a finished term whose data no longer changes much, and
// only a handful of requests — all of them answered from the server's disk cache on a rerun.
import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { readSheet } from 'read-excel-file/node';

test.skip(!process.env.LIVE, 'set LIVE=1 to run against the real server and Yonsei');

/** A course that has a description on Yonsei's side (most have none). */
const DESCRIBED = 'CLC3101-01-00';

async function counts(page: Page): Promise<{ shown: number; total: number }> {
  const text = await page.getByTestId('result-count').innerText();
  const match = /^([\d,]+) of ([\d,]+) courses?/.exec(text.replace(/\s+/g, ' ').trim());
  if (!match) throw new Error(`Unexpected result count: ${text}`);
  return { shown: Number(match[1]!.replace(/,/g, '')), total: Number(match[2]!.replace(/,/g, '')) };
}

test('real data: browse the English lectures, plan two courses, read a detail view, export', async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.addInitScript(() => {
    const key = 'yonsei-course-planner:v1';
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({ version: 1, term: { year: '2026', semester: '20' } }));
  });
  await page.goto('/');

  // English lectures of 2026 / 2nd semester with the default filters (exchange-eligible graduate courses).
  await expect(page.getByTestId('mode-english')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('course-row').first()).toBeVisible();
  await expect(page.getByTestId('refresh')).toBeVisible(); // loading has finished
  const all = await counts(page);
  expect(all.total).toBeGreaterThan(1000);
  expect(all.shown).toBeGreaterThan(20);
  expect(all.shown).toBeLessThan(all.total / 2);
  await expect(page.getByTestId('truncated-warning')).toHaveCount(0);

  // Excluding a day hides the courses that meet on it.
  await page.getByRole('button', { name: 'Exclude Friday' }).click();
  const withoutFriday = await counts(page);
  expect(withoutFriday.shown).toBeLessThan(all.shown);
  expect(withoutFriday.shown).toBeGreaterThan(0);
  expect(await page.locator('[data-testid="course-row"] [data-col="time"]').allInnerTexts()).not.toContainEqual(expect.stringContaining('Fri'));

  // Two courses on the calendar.
  const rows = page.getByTestId('course-row');
  const codes = [await rows.nth(0).locator('[data-col="code"]').innerText(), await rows.nth(1).locator('[data-col="code"]').innerText()].map((c) => c.trim());
  await rows.nth(0).getByTestId('calendar-course').click();
  await rows.nth(1).getByTestId('calendar-course').click();
  await expect(page.getByTestId('saved-item')).toHaveCount(2);
  await expect(page.getByTestId('plan-totals')).toContainText('2 courses');
  expect(await page.getByTestId('calendar-block').count()).toBeGreaterThanOrEqual(2);

  // A detail view with a description, loaded from Yonsei.
  await page.getByRole('button', { name: 'Remove filter: Exchange-eligible only' }).click();
  await page.getByRole('button', { name: /^Remove filter: Category/ }).click();
  await page.getByRole('button', { name: 'Exclude Friday' }).click();
  await page.getByPlaceholder(/Filter by name/).fill(DESCRIBED);
  await expect(rows).toHaveCount(1);
  await rows.first().click();
  const detail = page.getByTestId('course-detail');
  await expect(detail.getByTestId('detail-title')).not.toBeEmpty();
  await expect(detail.getByTestId('detail-description')).toContainText(/\w{4,}.{150,}/s);
  await expect(detail.getByTestId('detail-description')).not.toContainText('Yonsei has no description');
  await expect(detail.getByTestId('detail-mileage')).toContainText(/applicants|no mileage/i);
  await page.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);

  // The plan as a real workbook.
  await page.getByTestId('export-menu').click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('export-xlsx').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('yonsei-plan-2026-20.xlsx');
  const file = testInfo.outputPath('plan.xlsx');
  await download.saveAs(file);
  expect(fs.readFileSync(file).subarray(0, 2).toString('latin1')).toBe('PK');
  const sheet = await readSheet(file);
  const header = sheet[0] as string[];
  expect(sheet).toHaveLength(3);
  expect(sheet.slice(1).map((r) => String(r[header.indexOf('Course code')])).sort()).toEqual([...codes].sort());
  expect(sheet.slice(1).map((r) => r[header.indexOf('In calendar')])).toEqual(['Yes', 'Yes']);

  expect(pageErrors).toEqual([]);
});
