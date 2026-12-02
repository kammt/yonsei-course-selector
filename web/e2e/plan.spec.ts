import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { readSheet } from 'read-excel-file/node';
import { addToCalendar, block, CLASH_A, CLASH_B, DEFAULT_COUNT, expectCount, FREE, openApp, OTHER, row, save, savedItem, TOTAL } from './helpers';
import { course, STORAGE_KEY } from './mock-api';

test.describe('my plan', () => {
  test('saving bookmarks a course; adding to the calendar also saves it', async ({ page }) => {
    await openApp(page);
    await expect(page.getByTestId('saved-empty')).toBeVisible();

    // Save only: on the list, not on the calendar.
    await save(page, FREE);
    await expect(savedItem(page, FREE)).toContainText('Innovation and Corporate Transformation');
    await expect(block(page, FREE)).toHaveCount(0);
    await expect(page.getByTestId('saved-count')).toHaveText('1');
    await expect(page.getByTestId('calendar-credits')).toHaveText('0');
    await expect(page.getByTestId('saved-credits')).toHaveText('3');
    await expect(row(page, FREE).getByTestId('save-course')).toHaveAttribute('aria-pressed', 'true');
    await expect(row(page, FREE).getByTestId('calendar-course')).toHaveAttribute('aria-pressed', 'false');

    // Add another one to the calendar: it is saved as well and gets a block.
    await addToCalendar(page, OTHER);
    await expect(savedItem(page, OTHER)).toBeVisible();
    await expect(block(page, OTHER)).toHaveCount(1);
    await expect(block(page, OTHER)).toContainText('Global IT Management');
    await expect(block(page, OTHER)).toContainText('ISM6011');
    await expect(block(page, OTHER)).toContainText('NMH702');
    await expect(row(page, OTHER).getByTestId('save-course')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('saved-count')).toHaveText('2');
    await expect(page.getByTestId('calendar-credits')).toHaveText('3');
    await expect(page.getByTestId('saved-credits')).toHaveText('6');

    // Taking it off the calendar keeps it saved.
    await savedItem(page, OTHER).getByTestId('saved-calendar-toggle').click();
    await expect(block(page, OTHER)).toHaveCount(0);
    await expect(savedItem(page, OTHER)).toBeVisible();
    await expect(page.getByTestId('calendar-credits')).toHaveText('0');

    // Un-saving a course that is on the calendar removes it from both.
    await savedItem(page, FREE).getByTestId('saved-calendar-toggle').click();
    await expect(block(page, FREE)).toHaveCount(1);
    await row(page, FREE).getByTestId('save-course').click();
    await expect(savedItem(page, FREE)).toHaveCount(0);
    await expect(block(page, FREE)).toHaveCount(0);
    await savedItem(page, OTHER).getByTestId('saved-remove').click();
    await expect(page.getByTestId('saved-empty')).toBeVisible();
  });

  test('two clashing courses are marked and listed in a warning', async ({ page }) => {
    await openApp(page);
    await addToCalendar(page, CLASH_A);
    await expect(page.getByTestId('conflict-warning')).toHaveCount(0);
    await addToCalendar(page, CLASH_B);
    await addToCalendar(page, FREE);

    const warning = page.getByTestId('conflict-warning');
    await expect(warning).toContainText('1 time conflict');
    const pair = warning.getByTestId('conflict-pair');
    await expect(pair).toHaveCount(1);
    await expect(pair).toContainText(course(CLASH_A).name);
    await expect(pair).toContainText(course(CLASH_B).name);
    await expect(pair).toContainText('Tue 09:00–11:50 (periods 1–3)');

    // Blocks: marked with an icon and a pattern (not by colour alone); the unrelated block is not marked.
    for (const code of [CLASH_A, CLASH_B]) {
      await expect(block(page, code)).toHaveAttribute('data-clash', 'true');
      await expect(block(page, code)).toHaveClass(/clash-hatch/);
      await expect(block(page, code).getByTestId('block-clash-icon')).toBeVisible();
      await expect(block(page, code)).toHaveAccessibleName(/clashes with/);
      await expect(savedItem(page, code).getByTestId('saved-clash')).toBeVisible();
    }
    await expect(block(page, FREE)).not.toHaveAttribute('data-clash', 'true');
    await expect(savedItem(page, FREE).getByTestId('saved-clash')).toHaveCount(0);

    // Side by side, in different colours.
    const a = (await block(page, CLASH_A).boundingBox())!;
    const b = (await block(page, CLASH_B).boundingBox())!;
    expect(Math.abs(a.y - b.y)).toBeLessThan(1);
    expect(Math.min(a.x + a.width, b.x + b.width)).toBeLessThanOrEqual(Math.max(a.x, b.x) + 1);
    const colour = (code: string) => block(page, code).evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(await colour(CLASH_A)).not.toBe(await colour(CLASH_B));

    // The table flags other courses that would clash, naming the course they clash with.
    const indicator = row(page, 'ISM6016-01-00').getByTestId('clash-indicator');
    await expect(indicator).toHaveAttribute('aria-label', new RegExp(`Clashes with .*${course(CLASH_A).name.slice(0, 20)}`));
    await expect(row(page, 'ISM6050-01-00').getByTestId('clash-indicator')).toHaveCount(0);

    // "Hide clashes" removes everything that shares a period with the calendar (calendar courses included).
    await page.getByTestId('filter-clashing').check();
    await expect(row(page, 'ISM6016-01-00')).toHaveCount(0);
    await expect(row(page, 'ISM6050-01-00')).toBeVisible();

    // Resolving the clash clears the warning.
    await savedItem(page, CLASH_B).getByTestId('saved-calendar-toggle').click();
    await expect(page.getByTestId('conflict-warning')).toHaveCount(0);
    await expect(block(page, CLASH_A)).not.toHaveAttribute('data-clash', 'true');
  });

  test('hovering a row previews it on the calendar', async ({ page }) => {
    await openApp(page);
    await expect(page.getByTestId('calendar-day')).toHaveText(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
    await row(page, FREE).hover();
    await expect(page.getByTestId('calendar-ghost')).toContainText('Innovation and Corporate Transformation');
    await page.getByTestId('plan-panel').hover();
    await expect(page.getByTestId('calendar-ghost')).toHaveCount(0);
  });

  test('clicking a calendar block or a saved course opens its details', async ({ page }) => {
    await openApp(page);
    await addToCalendar(page, FREE);
    await block(page, FREE).click();
    await expect(page.getByTestId('detail-title')).toHaveText('Innovation and Corporate Transformation');
    await page.getByTestId('detail-close').click();
    await savedItem(page, FREE).getByRole('button', { name: 'Innovation and Corporate Transformation', exact: true }).click();
    await expect(page.getByTestId('course-detail')).toBeVisible();
  });

  test('a plan is kept per term, with a hint about other terms', async ({ page }) => {
    await openApp(page);
    await addToCalendar(page, FREE);
    await save(page, OTHER);
    await expect(page.getByTestId('other-terms')).toHaveCount(0);

    await page.getByLabel('Semester').selectOption('10');
    await expect(page.getByTestId('plan-term')).toHaveText('2026 1st Semester');
    await expect(page.getByTestId('saved-empty')).toBeVisible();
    await expect(page.getByTestId('calendar-block')).toHaveCount(0);
    await expect(page.getByTestId('other-terms')).toContainText('You also have saved courses in');
    await page.getByTestId('other-term-2026-20').click();
    await expect(page.getByTestId('plan-term')).toHaveText('2026 2nd Semester');
    await expect(page.getByTestId('saved-item')).toHaveCount(2);
    await expect(block(page, FREE)).toHaveCount(1);
  });
});

test.describe('persistence', () => {
  test('a reload restores the plan, the filters, the mode and the term', async ({ page }) => {
    await openApp(page);
    await addToCalendar(page, CLASH_A);
    await addToCalendar(page, CLASH_B);
    await save(page, OTHER);
    await page.getByTestId('exclude-day-4').click();
    await page.getByTestId('filter-exchange').uncheck();
    await page.getByRole('searchbox', { name: 'Filter loaded courses' }).fill('management');
    const count = await page.getByTestId('result-count').innerText();
    expect(count).not.toBe(`${DEFAULT_COUNT} of ${TOTAL} courses`);

    await page.reload();
    await expect(page.getByTestId('course-row').first()).toBeVisible();
    await expect(page.getByLabel('Year')).toHaveValue('2026');
    await expect(page.getByLabel('Semester')).toHaveValue('20');
    await expect(page.getByTestId('result-count')).toHaveText(count);
    await expect(page.getByTestId('exclude-day-4')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('filter-exchange')).not.toBeChecked();
    await expect(page.getByRole('searchbox', { name: 'Filter loaded courses' })).toHaveValue('management');
    await expect(page.getByTestId('saved-item')).toHaveCount(3);
    await expect(block(page, CLASH_A)).toHaveCount(1);
    await expect(block(page, CLASH_B)).toHaveCount(1);
    await expect(block(page, OTHER)).toHaveCount(0);
    await expect(page.getByTestId('conflict-warning')).toBeVisible();

    const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), STORAGE_KEY);
    expect(stored.version).toBe(1);
    expect(stored.plans['2026-20'].saved).toHaveLength(3);
    expect(stored.plans['2026-20'].calendar).toHaveLength(2);
  });

  test('the search mode and a submitted keyword search survive a reload', async ({ page }) => {
    const api = await openApp(page);
    await page.getByTestId('mode-keyword').click();
    await page.getByLabel('Keyword').fill('Security');
    await page.getByTestId('keyword-search').click();
    await expect(page.getByTestId('course-row').first()).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('course-row').first()).toBeVisible();
    await expect(page.getByTestId('mode-keyword')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByLabel('Keyword')).toHaveValue('Security');
    expect(api.callsTo('/api/courses/stream').at(-1)?.searchParams.get('keyword')).toBe('Security');
  });
});

test.describe('export', () => {
  test('Excel export downloads a real .xlsx with the saved courses', async ({ page }, testInfo) => {
    await openApp(page);
    await addToCalendar(page, CLASH_A);
    await addToCalendar(page, CLASH_B);
    await save(page, FREE);

    await page.getByTestId('export-menu').click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('export-xlsx').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('yonsei-plan-2026-20.xlsx');
    const file = testInfo.outputPath('plan.xlsx');
    await download.saveAs(file);

    // A real workbook: a zip container that an xlsx reader can parse.
    expect(fs.readFileSync(file).subarray(0, 2).toString('latin1')).toBe('PK');
    const rows = await readSheet(file);
    const header = rows[0] as string[];
    expect(header.slice(0, 9)).toEqual(['Course code', 'Course name', 'Subtitle', 'Credits', 'Professor', 'Time', 'Room', 'In calendar', 'Conflicts with']);
    expect(rows).toHaveLength(4);
    const col = (name: string) => header.indexOf(name);
    const byCode = new Map(rows.slice(1).map((r) => [String(r[col('Course code')]), r]));
    expect([...byCode.keys()].sort()).toEqual([CLASH_A, CLASH_B, FREE].sort());

    const a = byCode.get(CLASH_A)!;
    expect(a[col('Course name')]).toBe(course(CLASH_A).name);
    expect(a[col('Credits')]).toBe(3);
    expect(a[col('Time')]).toBe('Tue 09:00–11:50');
    expect(a[col('Room')]).toBe('NMH111');
    expect(a[col('In calendar')]).toBe('Yes');
    expect(String(a[col('Conflicts with')])).toContain(CLASH_B);
    expect(String(byCode.get(CLASH_B)![col('Conflicts with')])).toContain(course(CLASH_A).name);
    const free = byCode.get(FREE)!;
    expect(free[col('In calendar')]).toBe('No');
    expect(free[col('Conflicts with')] ?? '').toBe('');
    expect(free[col('Exchange students')]).toBe('Eligible');
  });

  test('CSV export downloads the same rows', async ({ page }, testInfo) => {
    await openApp(page);
    await addToCalendar(page, FREE);
    await page.getByTestId('export-menu').click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('export-csv').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('yonsei-plan-2026-20.csv');
    const file = testInfo.outputPath('plan.csv');
    await download.saveAs(file);
    const text = fs.readFileSync(file, 'utf8');
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const lines = text.slice(1).trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('Course code,Course name');
    expect(lines[1]).toContain('ISM6018-01-00,Innovation and Corporate Transformation,,3,CHUNG YUNHO,Mon 12:00–14:50,NMHB106,Yes,');
  });

  test('exports are disabled while nothing is saved', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('export-menu').click();
    await expect(page.getByTestId('export-xlsx')).toBeDisabled();
    await expect(page.getByTestId('export-csv')).toBeDisabled();
    await expect(page.getByTestId('export-json')).toBeDisabled();
    await expect(page.getByTestId('import-json')).toBeEnabled();
  });

  test('JSON backup can be exported and imported again', async ({ page }, testInfo) => {
    await openApp(page);
    await addToCalendar(page, CLASH_A);
    await save(page, FREE);
    await page.getByTestId('export-menu').click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('export-json').click();
    const download = await downloadPromise;
    const file = testInfo.outputPath('backup.json');
    await download.saveAs(file);
    const backup = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(backup.app).toBe('yonsei-course-planner');
    expect(backup.plans['2026-20'].saved).toHaveLength(2);

    // Empty the plan, then restore it from the file.
    await savedItem(page, CLASH_A).getByTestId('saved-remove').click();
    await savedItem(page, FREE).getByTestId('saved-remove').click();
    await expect(page.getByTestId('saved-empty')).toBeVisible();
    await page.getByTestId('import-file').setInputFiles(file);
    await expect(page.getByTestId('plan-flash')).toContainText('Imported 2 saved courses (2026 2nd Semester)');
    await expect(page.getByTestId('saved-item')).toHaveCount(2);
    await expect(block(page, CLASH_A)).toHaveCount(1);
    await expect(block(page, FREE)).toHaveCount(0);

    // A file that is not a backup is rejected with a message.
    await page.getByTestId('import-file').setInputFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
    await expect(page.getByTestId('plan-flash')).toContainText('not a Yonsei Course Planner backup');
    await expect(page.getByTestId('saved-item')).toHaveCount(2);
  });
});

test('the count after filtering still reflects the default filters', async ({ page }) => {
  await openApp(page);
  await expectCount(page, DEFAULT_COUNT, TOTAL);
});
