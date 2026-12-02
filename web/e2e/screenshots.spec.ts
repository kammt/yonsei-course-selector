// Not a test of behaviour: renders the main views in both themes and at two widths
// and writes them to e2e/screenshots/. Run with `npm run screenshots`.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { addToCalendar, CLASH_A, CLASH_B, FREE, openApp, OTHER, row, save } from './helpers';
import { mockApi } from './mock-api';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'screenshots');
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(OUT, `${name}.png`), animations: 'disabled' });

const SIZES = { wide: { width: 1600, height: 1000 }, narrow: { width: 900, height: 1000 } } as const;

/** A plan with four calendar courses (two of them clashing) and one that is only saved. */
async function fillPlan(page: Page) {
  for (const code of [CLASH_A, CLASH_B, FREE, OTHER]) await addToCalendar(page, code);
  await addToCalendar(page, 'ISM6007-01-00');
  await save(page, 'ISM6050-01-00');
  // Clicking rows scrolled the list; start the pictures at its top.
  await page.getByTestId('results-table').evaluate((el) => el.scrollTo(0, 0));
}

for (const theme of ['light', 'dark'] as const) {
  for (const size of ['wide', 'narrow'] as const) {
    test(`${size} ${theme}`, async ({ page }) => {
      await page.setViewportSize(SIZES[size]);
      await openApp(page, {}, { theme });
      await fillPlan(page);
      await page.mouse.move(0, 0);
      await expect(page.getByTestId('calendar-ghost')).toHaveCount(0);

      if (size === 'wide') {
        await expect(page.getByTestId('conflict-warning')).toBeVisible();
        await shot(page, `${size}-${theme}-plan`);
        // Hovering a row previews it on the calendar.
        await row(page, 'ISM6016-01-00').hover();
        await expect(page.getByTestId('calendar-ghost').first()).toBeVisible();
        await shot(page, `${size}-${theme}-hover-preview`);
      } else {
        await shot(page, `${size}-${theme}-results`);
        await page.getByTestId('open-plan').click();
        await expect(page.getByTestId('conflict-warning')).toBeVisible();
        await shot(page, `${size}-${theme}-plan`);
        await page.keyboard.press('Escape');
      }

      await row(page, FREE).click();
      await expect(page.getByTestId('mileage-table')).toBeVisible();
      await expect(page.getByTestId('detail-description')).toContainText('British Invasion');
      await page.mouse.move(0, 0);
      await shot(page, `${size}-${theme}-detail`);

      await page.getByTestId('mileage-row').nth(1).getByTestId('mileage-ranks-toggle').click();
      await expect(page.getByTestId('mileage-ranks')).toBeVisible();
      await page.getByTestId('detail-mileage').scrollIntoViewIfNeeded();
      await page.getByTestId('mileage-ranks').scrollIntoViewIfNeeded();
      await shot(page, `${size}-${theme}-detail-mileage`);
    });
  }

  test(`empty upcoming term ${theme}`, async ({ page }) => {
    await page.setViewportSize(SIZES.wide);
    await mockApi(page);
    await page.addInitScript((t) => {
      if (!localStorage.getItem('yonsei-course-planner:v1')) localStorage.setItem('yonsei-course-planner:v1', JSON.stringify({ version: 1, theme: t }));
    }, theme);
    await page.goto('/');
    await expect(page.getByTestId('state-empty')).toBeVisible();
    await shot(page, `wide-${theme}-empty-term`);
  });
}

test('browse mode and columns menu', async ({ page }) => {
  await page.setViewportSize(SIZES.wide);
  await openApp(page);
  await page.getByTestId('mode-browse').click();
  await expect(page.getByTestId('state-idle')).toBeVisible();
  await shot(page, 'wide-light-browse-idle');
  await page.getByTestId('browse-category').selectOption('s1');
  await page.getByTestId('browse-search').click();
  await expect(page.getByTestId('course-row').first()).toBeVisible();
  await page.getByTestId('columns-menu').click();
  await expect(page.getByTestId('column-toggle-campus')).toBeVisible();
  await shot(page, 'wide-light-browse-columns');
});
