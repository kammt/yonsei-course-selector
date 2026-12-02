import { expect, test } from '@playwright/test';
import { addToCalendar, block, CLASH_A, CLASH_B, FREE, openApp, row, savedItem } from './helpers';

test.describe('course detail', () => {
  test('shows every field, the description, notes and the mileage history', async ({ page }) => {
    const api = await openApp(page);
    await row(page, FREE).click();
    const detail = page.getByTestId('course-detail');
    await expect(detail).toBeVisible();
    await expect(page.getByTestId('detail-title')).toHaveText('Innovation and Corporate Transformation');
    await expect(detail).toContainText('ISM6018-01-00');
    await expect(detail).toContainText('Open to exchange students');
    await expect(detail).toContainText('CHUNG YUNHO');

    // Schedule
    const schedule = page.getByTestId('detail-schedule');
    await expect(schedule).toContainText('Monday');
    await expect(schedule).toContainText('12:00–14:50');
    await expect(schedule).toContainText('periods 4–6');
    await expect(schedule).toContainText('NMHB106');
    await expect(schedule).toContainText('Mon4,5,6');
    await expect(page.getByTestId('detail-changed')).toContainText('room');
    await expect(page.getByTestId('detail-listings').locator('tbody tr')).toHaveCount(2);

    // Description
    await expect(page.getByTestId('detail-description')).toContainText('British Invasion');
    const description = api.callsTo('/api/course/description')[0].searchParams;
    expect(Object.fromEntries(description)).toEqual({
      year: '2026',
      semester: '20',
      sysinst: expect.any(String),
      code: 'ISM6018',
      name: 'Innovation and Corporate Transformation',
    });

    // Notes
    await expect(page.getByTestId('detail-notes')).toContainText('UIC students Only');
    expect(Object.fromEntries(api.callsTo('/api/course/notes')[0].searchParams)).toMatchObject({ code: 'ISM6018', section: '01', lab: '00' });

    // Mileage history: one row per term with data, plus the term without any
    const mileage = page.getByTestId('detail-mileage');
    await expect(page.getByTestId('mileage-summary')).toContainText('17 applicants for 25 seats');
    await expect(page.getByTestId('mileage-row')).toHaveCount(5);
    await expect(mileage).toContainText('No mileage bidding recorded');
    const first = page.getByTestId('mileage-row').first();
    await expect(first).toContainText('2026-2nd Semester');
    await expect(first).toContainText('25(Y)');
    await expect(first).toContainText('9.4'); // average bid, rounded
    for (const heading of ['Seats', 'Applicants', 'Major quota', 'Seats per grade', 'Exchange', 'Max bid', 'Min', 'Avg', 'Max']) {
      await expect(mileage.getByRole('columnheader', { name: heading, exact: true })).toBeVisible();
    }

    // Bidder ranking is fetched on demand, for the chosen term
    expect(api.callsTo('/api/course/mileage/ranks')).toHaveLength(0);
    await page.getByTestId('mileage-row').nth(1).getByTestId('mileage-ranks-toggle').click();
    const ranks = page.getByTestId('mileage-ranks');
    await expect(ranks.locator('tbody tr')).toHaveCount(5);
    await expect(ranks).toContainText('115/126');
    const ranksCall = api.callsTo('/api/course/mileage/ranks')[0].searchParams;
    expect(ranksCall.get('year')).toBe('2026');
    expect(ranksCall.get('semester')).toBe('10');

    // No equivalents section without an equivalent-course group
    await expect(page.getByTestId('detail-equivalents')).toHaveCount(0);
    expect(api.callsTo('/api/course/equivalents')).toHaveLength(0);
  });

  test('equivalent courses are listed when the course has a group', async ({ page }) => {
    const api = await openApp(page, {}, { filters: { exchangeOnly: false, categories: [], hideCancelled: false } });
    const first = page.locator('[data-testid="course-row"]').first();
    await page.getByRole('searchbox', { name: 'Filter loaded courses' }).fill('CLC3101');
    await expect(page.getByTestId('course-row')).not.toHaveCount(0);
    await first.click();
    await expect(page.getByTestId('detail-equivalents')).toContainText('THE BRITISH INVASION');
    expect(api.callsTo('/api/course/equivalents')[0].searchParams.get('equivalentCode')).toBeTruthy();
  });

  test('save and calendar actions work from the detail view', async ({ page }) => {
    await openApp(page);
    await addToCalendar(page, CLASH_A);
    await row(page, CLASH_B).click();
    // Not on the calendar yet: the drawer warns that it would clash.
    await expect(page.getByTestId('detail-clash')).toContainText('Would clash with your calendar');
    await expect(page.getByTestId('detail-clash')).toContainText('Tue 09:00–11:50');

    await page.getByTestId('detail-save').click();
    await expect(page.getByTestId('detail-save')).toHaveText('Saved');
    await expect(savedItem(page, CLASH_B)).toBeVisible();
    await expect(block(page, CLASH_B)).toHaveCount(0);

    await page.getByTestId('detail-calendar').click();
    await expect(page.getByTestId('detail-calendar')).toHaveText('On calendar');
    await expect(block(page, CLASH_B)).toHaveCount(1);
    await expect(page.getByTestId('conflict-warning')).toBeVisible();

    await page.getByTestId('detail-save').click(); // un-save → off the calendar too
    await expect(page.getByTestId('detail-calendar')).toHaveText('Add to calendar');
    await expect(savedItem(page, CLASH_B)).toHaveCount(0);
  });

  test('the Syllabus link opens the server page in a new tab, only when the feature exists', async ({ page }) => {
    await openApp(page);
    await row(page, FREE).click();
    const link = page.getByTestId('detail-syllabus');
    await expect(link).toHaveAttribute('target', '_blank');
    const href = new URL((await link.getAttribute('href'))!, 'http://x');
    expect(href.pathname).toBe('/api/syllabus');
    expect(Object.fromEntries(href.searchParams)).toMatchObject({ year: '2026', semester: '20', code: 'ISM6018', section: '01', lab: '00' });
    const popupPromise = page.waitForEvent('popup');
    await link.click();
    const popup = await popupPromise;
    await expect(popup.getByRole('heading')).toHaveText('Syllabus (mock)');
  });

  test('no Syllabus button when the server does not support it', async ({ page }) => {
    await openApp(page, { syllabus: false });
    await row(page, FREE).click();
    await expect(page.getByTestId('course-detail')).toBeVisible();
    await expect(page.getByTestId('detail-syllabus')).toHaveCount(0);
  });

  test('each section has its own error state', async ({ page }) => {
    await openApp(page, { failPaths: ['/api/course/description', '/api/course/mileage'] });
    await row(page, FREE).click();
    await expect(page.getByTestId('detail-description').getByRole('alert')).toContainText('Yonsei did not answer');
    await expect(page.getByTestId('detail-mileage').getByRole('alert')).toBeVisible();
    await expect(page.getByTestId('detail-description').getByRole('button', { name: 'Retry' })).toBeVisible();
    await expect(page.getByTestId('detail-notes')).toContainText('UIC students Only'); // the others still load
  });

  test('keyboard: Enter opens the row, Escape closes and returns focus', async ({ page }) => {
    await openApp(page);
    await row(page, FREE).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('course-detail')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('course-detail')).toHaveCount(0);
    await expect(row(page, FREE)).toBeFocused();
  });
});
