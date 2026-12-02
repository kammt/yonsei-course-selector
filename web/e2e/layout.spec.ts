import { expect, test } from '@playwright/test';
import { addToCalendar, block, expectNoPageScroll, FREE, openApp, OTHER, row, save } from './helpers';

test.describe('theme', () => {
  test('dark mode can be switched on and is remembered', async ({ page }) => {
    await openApp(page);
    const html = page.locator('html');
    const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await expect(html).toHaveAttribute('data-theme', 'light');
    const light = await background();

    await page.getByTestId('theme-dark').click();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByTestId('theme-dark')).toHaveAttribute('aria-checked', 'true');
    expect(await background()).not.toBe(light);
    // The primary colour is a lighter blue in dark mode, not Yonsei blue itself.
    const primary = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim());
    expect(await primary()).not.toBe('#003876');

    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await page.getByTestId('theme-light').click();
    await expect(html).toHaveAttribute('data-theme', 'light');
    expect(await primary()).toBe('#003876');
  });

  test('"system" follows the OS colour scheme', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await openApp(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });
});

test.describe('layout', () => {
  test('wide: the plan sits next to the results and the page never scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 950 });
    await openApp(page);
    await expect(page.getByTestId('plan-panel')).toBeVisible();
    await expect(page.getByTestId('open-plan')).toBeHidden();
    const table = (await page.getByTestId('results-table').boundingBox())!;
    const plan = (await page.getByTestId('plan-panel').boundingBox())!;
    expect(table.x + table.width).toBeLessThanOrEqual(plan.x + 1);
    await expectNoPageScroll(page);

    // Many columns: the table scrolls inside its own container.
    await page.getByTestId('columns-menu').click();
    for (const id of ['campus', 'courseType', 'grade', 'language', 'exchange', 'evaluation', 'delivery', 'session', 'notes', 'cancelled']) {
      await page.getByTestId(`column-toggle-${id}`).check();
    }
    await page.keyboard.press('Escape');
    const scrolls = await page.getByTestId('results-table').evaluate((el) => el.scrollWidth > el.clientWidth);
    expect(scrolls).toBe(true);
    await expectNoPageScroll(page);

    // The detail drawer leaves the plan visible.
    await row(page, FREE).click();
    const detailRight = async () => {
      const box = (await page.getByTestId('course-detail').boundingBox())!;
      return box.x + box.width;
    };
    await expect.poll(detailRight).toBeLessThanOrEqual(plan.x + 1); // once it has slid in
    await expectNoPageScroll(page);
  });

  test('narrow: the plan becomes a slide-over behind a button with the saved count', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 800 });
    await openApp(page);
    await expect(page.getByTestId('plan-panel')).toBeHidden();
    const button = page.getByTestId('open-plan');
    await expect(button).toBeVisible();
    await expect(page.getByTestId('plan-count')).toHaveText('0');
    await addToCalendar(page, FREE);
    await save(page, OTHER);
    await expect(page.getByTestId('plan-count')).toHaveText('2');
    await expectNoPageScroll(page);

    await button.click();
    await expect(page.getByTestId('plan-panel')).toBeVisible();
    await expect(page.getByTestId('saved-item')).toHaveCount(2);
    await expect(block(page, FREE)).toBeVisible();
    await expect(page.getByTestId('close-plan')).toBeFocused();
    await expectNoPageScroll(page);

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('plan-panel')).toBeHidden();

    // Opening a course from the slide-over shows its details (and closes the slide-over).
    await button.click();
    await block(page, FREE).click();
    await expect(page.getByTestId('course-detail')).toBeVisible();
    await expect(page.getByTestId('plan-panel')).toBeHidden();
    await page.getByTestId('detail-close').click();

    await button.click();
    await page.getByTestId('plan-scrim').click({ position: { x: 20, y: 300 } });
    await expect(page.getByTestId('plan-panel')).toBeHidden();
  });

  test('phone width still works without sideways page scroll', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await openApp(page);
    await expectNoPageScroll(page);
    await page.getByTestId('open-plan').click();
    await expect(page.getByTestId('plan-panel')).toBeVisible();
    await expectNoPageScroll(page);
  });
});
