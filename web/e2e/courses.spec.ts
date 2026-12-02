import { expect, test } from '@playwright/test';
import { DEFAULT_COUNT, defaultVisible, expectCount, expectNoPageScroll, FREE, openApp, row, TOTAL } from './helpers';
import { browse, english, mockApi, seedTerm, STORAGE_KEY } from './mock-api';

test.describe('loading courses', () => {
  test('loads the English lectures over the stream and shows them', async ({ page }) => {
    const api = await openApp(page);
    await expectCount(page, DEFAULT_COUNT, TOTAL);
    await expect(row(page, 'ISM6018-01-00')).toContainText('Innovation and Corporate Transformation');
    await expect(row(page, 'ISM6018-01-00')).toContainText('Mon 12:00–14:50');
    await expect(page.getByTestId('load-status')).toContainText('Fetched');
    const [request] = api.callsTo('/api/courses/stream');
    expect(Object.fromEntries(request.searchParams)).toEqual({ mode: 'english', year: '2026', semester: '20' });
    await expectNoPageScroll(page);
  });

  test('the upcoming term is the default; when it is empty the app says so and offers earlier terms', async ({ page }) => {
    const api = await mockApi(page);
    await page.goto('/');
    await expect(page.getByTestId('state-empty')).toContainText('No English lectures are published for 2027 1st Semester yet');
    await expectCount(page, 0, 0);
    expect(api.callsTo('/api/courses/stream')[0].searchParams.get('year')).toBe('2027');
    await expect(page.getByTestId('switch-term-2026-10')).toBeVisible();

    await page.getByTestId('switch-term-2026-20').click();
    await expect(page.getByTestId('course-row').first()).toBeVisible();
    await expectCount(page, DEFAULT_COUNT, TOTAL);
    await expect(page.getByLabel('Year')).toHaveValue('2026');
    await expect(page.getByLabel('Semester')).toHaveValue('20');
  });

  test('a barely published term gets a hint with the same switches', async ({ page }) => {
    await mockApi(page, { upcomingCourses: 4 });
    await page.goto('/');
    await expect(page.getByTestId('sparse-term')).toContainText('Only 4 English lectures are published for 2027 1st Semester so far');
    await page.getByTestId('sparse-term').getByTestId('switch-term-2026-10').click();
    await expect(page.getByLabel('Semester')).toHaveValue('10');
    await expect(page.getByTestId('sparse-term')).toBeHidden();
  });

  test('the term selector reloads the list', async ({ page }) => {
    const api = await openApp(page);
    await page.getByLabel('Semester').selectOption('10');
    await expectCount(page, english.courses.slice(0, 120).filter(defaultVisible).length, 120);
    expect(api.callsTo('/api/courses/stream').at(-1)?.searchParams.get('semester')).toBe('10');
  });

  test('Refresh bypasses the cache; a repeated search is marked as cached', async ({ page }) => {
    const api = await openApp(page);
    await expect(page.getByTestId('from-cache')).toBeHidden();
    await page.getByTestId('mode-online').click();
    await expect(page.getByTestId('state-empty')).toContainText('no online lectures');
    await expect(page.getByTestId('state-empty')).toContainText('use the Delivery filter');
    await page.getByTestId('mode-english').click();
    await expect(page.getByTestId('from-cache')).toBeVisible();
    await page.getByTestId('refresh').click();
    await expect(page.getByTestId('from-cache')).toBeHidden();
    expect(api.callsTo('/api/courses/stream').at(-1)?.searchParams.get('refresh')).toBe('1');
  });

  test('a failing search shows the error with a retry and keeps what arrived', async ({ page }) => {
    await mockApi(page, { streamError: 'Yonsei did not respond in time.' });
    await seedTerm(page, { filters: { exchangeOnly: false, categories: [], hideCancelled: false } });
    await page.goto('/');
    await expect(page.getByRole('alert').filter({ hasText: 'Yonsei did not respond in time.' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
    await expect(page.getByTestId('course-row')).not.toHaveCount(0);
  });

  test('an unreachable server shows an error state instead of a blank page', async ({ page }) => {
    await mockApi(page, { failPaths: ['/api/meta', '/api/courses/stream'] });
    await page.goto('/');
    await expect(page.getByTestId('state-error')).toContainText('Yonsei did not answer');
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  });

  test('2,000+ rows stay fast: the table is virtualised', async ({ page }) => {
    await openApp(page, { bigList: 2264 }, { filters: { exchangeOnly: false, categories: [], hideCancelled: false } });
    await expectCount(page, 2264, 2264);
    const table = page.getByTestId('results-table');
    await expect(table).toHaveAttribute('aria-rowcount', '2265');
    expect(await page.getByTestId('course-row').count()).toBeLessThan(80);
    await table.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await expect(page.locator('[data-testid="course-row"][aria-rowindex="2265"]')).toBeVisible();
    expect(await page.getByTestId('course-row').count()).toBeLessThan(80);
  });
});

test.describe('search modes', () => {
  test('Browse: category → college → department cascade, then Search', async ({ page }) => {
    const api = await openApp(page);
    await page.getByTestId('mode-browse').click();
    await expect(page.getByTestId('state-idle')).toContainText('Choose a category');
    await expect(page.getByTestId('browse-search')).toBeDisabled();
    await expect(page.getByTestId('browse-college')).toBeDisabled();

    await page.getByTestId('browse-category').selectOption('s1');
    await expect(page.getByTestId('browse-college')).toBeEnabled();
    await expect(page.getByTestId('browse-college').locator('option')).not.toHaveCount(1);
    expect(api.callsTo('/api/colleges').at(-1)?.searchParams.get('category')).toBe('s1');
    const college = await page.getByTestId('browse-college').locator('option').nth(1).getAttribute('value');
    await page.getByTestId('browse-college').selectOption(college!);
    await expect(page.getByTestId('browse-department').locator('option')).not.toHaveCount(1);
    expect(api.callsTo('/api/departments').at(-1)?.searchParams.get('college')).toBe(college);

    await page.getByTestId('browse-search').click();
    await expect(page.getByTestId('course-row').first()).toBeVisible();
    const query = api.callsTo('/api/courses/stream').at(-1)!.searchParams;
    expect(query.get('mode')).toBe('browse');
    expect(query.get('category')).toBe('s1');
    expect(query.get('college')).toBe(college);
    // The category filter of the results does not apply to a browse search (the form chose the category).
    await expect(page.getByTestId('filter-category')).toBeDisabled();
    await page.getByTestId('filter-exchange').uncheck();
    await page.getByTestId('filter-cancelled').uncheck();
    await expectCount(page, browse.courses.length, browse.courses.length);
  });

  test('Browse: says so when Yonsei capped the result at 200 rows', async ({ page }) => {
    await openApp(page, { truncated: true }, { mode: 'browse', browse: { category: 's1' }, submitted: { browse: { category: 's1' }, keyword: null } });
    await expect(page.getByTestId('truncated-warning')).toContainText('Some courses are missing.');
    await expect(page.getByTestId('truncated-warning')).toContainText('add a college, department, grade or credit value');
  });

  test('Browse: names the one department that stayed capped, calmly', async ({ page }) => {
    await openApp(
      page,
      { truncated: true, truncatedIn: ['Ewha Womans University'] },
      { mode: 'browse', browse: { category: 's3' }, submitted: { browse: { category: 's3' }, keyword: null } },
    );
    const notice = page.getByTestId('truncated-warning');
    await expect(notice).toContainText('Everything is loaded except part of Ewha Womans University.');
    await expect(notice).not.toContainText('missing');
  });

  test('Keyword: says that matches may be missing when Yonsei stopped at 200 rows', async ({ page }) => {
    await openApp(
      page,
      { truncated: true },
      { mode: 'keyword', keyword: { keywordType: '2', keyword: 'an' }, submitted: { browse: null, keyword: { keywordType: '2', keyword: 'an' } } },
    );
    await expect(page.getByTestId('truncated-warning')).toContainText('Some matches may be missing.');
    await expect(page.getByTestId('truncated-warning')).toContainText('only the ones from 2026 2nd Semester are listed here');
  });

  test('Keyword: a capped search without a match in this term asks for a more specific keyword', async ({ page }) => {
    await mockApi(page, { truncated: true });
    await seedTerm(page, { mode: 'keyword', keyword: { keywordType: '2', keyword: 'qqzz' }, submitted: { browse: null, keyword: { keywordType: '2', keyword: 'qqzz' } } });
    await page.goto('/');
    await expect(page.getByTestId('state-empty')).toContainText('None of the first 200 matches are from 2026 2nd Semester');
    await expect(page.getByTestId('state-empty')).not.toContainText('broader');
  });

  test('courses that gain listings later in the stream end up complete, under their home department', async ({ page }) => {
    await openApp(page, { lateListings: true });
    await expectCount(page, DEFAULT_COUNT, TOTAL);
    // ISM6018 is listed under "Study Abroad Course Graduate" first; the second listing arrives in a later batch.
    const department = row(page, FREE).locator('[data-col="department"]');
    await expect(department).toContainText('Graduate School of International Studies Global Studies');
    await expect(department).toContainText('+1');
    await expect(department).not.toContainText('Study Abroad');
    // The department filter still finds the course under either listing.
    await page.getByTestId('filter-department').click();
    await page.getByRole('dialog', { name: 'Department' }).locator('label:has(span[title="Study Abroad Course Graduate"]) input').check();
    const abroad = english.courses.filter((c) => defaultVisible(c) && c.listings.some((l) => l.department === 'Study Abroad Course Graduate'));
    await expectCount(page, abroad.length, TOTAL);
    await expect(row(page, FREE)).toBeVisible();
  });

  test('a slow first load explains itself and an older, slower answer never replaces a newer one', async ({ page }) => {
    await mockApi(page, { slowTerms: { '2026-20': 1500 } });
    await seedTerm(page);
    await page.goto('/');
    await expect(page.getByTestId('loading-note')).toContainText('Loading courses from Yonsei');
    await expect(page.getByTestId('loading-note')).toContainText('10 to 30 seconds');
    // Switch the term while 2026/2nd is still loading: its late answer must not replace the newer term's rows.
    await page.getByLabel('Semester').selectOption('10');
    await expect(page.getByTestId('result-count')).toContainText('of 120 courses');
    await page.waitForTimeout(2000);
    await expect(page.getByTestId('result-count')).toContainText('of 120 courses');
    await expect(page.getByTestId('loading-note')).toHaveCount(0);
  });

  test('Keyword: needs two characters, then searches', async ({ page }) => {
    const api = await openApp(page);
    await page.getByTestId('mode-keyword').click();
    await expect(page.getByTestId('state-idle')).toBeVisible();
    await page.getByLabel('Keyword').fill('G');
    await expect(page.getByTestId('keyword-search')).toBeDisabled();
    await expect(page.getByRole('alert')).toHaveText('Enter at least 2 characters.');
    // Yonsei rejects digits in a professor's name; the form says so instead of sending the search
    await page.getByTestId('keyword-type').selectOption('3');
    await page.getByLabel('Keyword').fill('Kim2');
    await expect(page.getByTestId('keyword-search')).toBeDisabled();
    await expect(page.getByRole('alert')).toHaveText('Yonsei does not accept digits for this kind of search.');
    await page.getByLabel('Keyword').fill('Global');
    await page.getByTestId('keyword-type').selectOption('2');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.getByTestId('keyword-search').click();
    await expect(page.getByTestId('course-row').first()).toBeVisible();
    const query = api.callsTo('/api/courses/stream').at(-1)!.searchParams;
    expect(Object.fromEntries(query)).toEqual({ mode: 'keyword', year: '2026', semester: '20', keywordType: '2', keyword: 'Global' });
    const expected = english.courses.filter((c) => /global/i.test(c.name));
    await expectCount(page, expected.filter(defaultVisible).length, expected.length);
  });
});

test.describe('client filters', () => {
  test('exchange-eligible filter is on by default and toggling it changes the count', async ({ page }) => {
    await openApp(page);
    const toggle = page.getByTestId('filter-exchange');
    await expect(toggle).toBeChecked();
    await expectCount(page, DEFAULT_COUNT, TOTAL);
    await toggle.uncheck();
    const withoutExchange = english.courses.filter((c) => c.category === 's3' && !c.cancelled).length;
    expect(withoutExchange).toBeGreaterThan(DEFAULT_COUNT);
    await expectCount(page, withoutExchange, TOTAL);
    await toggle.check();
    await expectCount(page, DEFAULT_COUNT, TOTAL);
  });

  test('category defaults to Graduate Programs and can be widened', async ({ page }) => {
    await openApp(page);
    await expect(page.getByTestId('filter-category')).toContainText('Graduate Programs');
    await page.getByTestId('filter-category').click();
    await page.getByRole('dialog', { name: 'Category' }).locator('label:has(span[title="Graduate Programs"]) input').uncheck();
    await expectCount(page, english.courses.filter((c) => c.exchangeEligible && !c.cancelled).length, TOTAL);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Category' })).toBeHidden();
  });

  test('excluded days hide every course meeting on those days', async ({ page }) => {
    await openApp(page);
    const tuesday = page.getByTestId('exclude-day-1');
    await expect(tuesday).toHaveAttribute('aria-pressed', 'false');
    await tuesday.click();
    await expect(tuesday).toHaveAttribute('aria-pressed', 'true');
    const visible = english.courses.filter(defaultVisible);
    const noTuesday = visible.filter((c) => !c.meetings.some((m) => m.day === 1));
    expect(noTuesday.length).toBeLessThan(visible.length);
    await expectCount(page, noTuesday.length, TOTAL);
    await expect(row(page, 'ISF6148-01-00')).toHaveCount(0); // Tue 1–3
    await expect(row(page, 'ISM6018-01-00')).toBeVisible(); // Mon 4–6

    await page.getByTestId('exclude-day-0').click();
    await expectCount(page, noTuesday.filter((c) => !c.meetings.some((m) => m.day === 0)).length, TOTAL);
    await expect(row(page, 'ISM6018-01-00')).toHaveCount(0);
    await expect(page.getByTestId('active-filters')).toContainText('Not on Mon, Tue');
  });

  test('quick text filter, active-filter chips and Reset filters', async ({ page }) => {
    await openApp(page);
    await page.getByRole('searchbox', { name: 'Filter loaded courses' }).fill('chung yunho');
    const expected = english.courses.filter(defaultVisible).filter((c) => /chung yunho/i.test(c.professor ?? ''));
    expect(expected.length).toBeGreaterThan(0);
    await expectCount(page, expected.length, TOTAL);
    await expect(page.getByTestId('filter-chip')).toHaveCount(4);

    await page.getByRole('searchbox', { name: 'Filter loaded courses' }).fill('zzzz-no-such-course');
    await expect(page.getByTestId('state-filtered-empty')).toContainText('Every loaded course is hidden by your filters');
    await page.getByTestId('state-filtered-empty').getByRole('button', { name: 'Reset filters' }).click();
    await expectCount(page, DEFAULT_COUNT, TOTAL);
    await expect(page.getByTestId('filter-exchange')).toBeChecked();

    // Removing a chip removes just that filter.
    await page.getByRole('button', { name: 'Remove filter: Exchange-eligible only' }).click();
    await expect(page.getByTestId('filter-exchange')).not.toBeChecked();
  });

  test('facet filters: credits and department', async ({ page }) => {
    await openApp(page, {}, { filters: { exchangeOnly: false, categories: [], hideCancelled: false } });
    await expectCount(page, TOTAL, TOTAL);
    await page.getByTestId('filter-credits').click();
    await page.getByRole('dialog', { name: 'Credits' }).locator('label:has(span[title="1"]) input').check();
    await expectCount(page, english.courses.filter((c) => c.credits === 1).length, TOTAL);
    await page.keyboard.press('Escape');
    await page.getByTestId('reset-filters').click();
    await expectCount(page, DEFAULT_COUNT, TOTAL);
  });
});

test.describe('results table', () => {
  test('columns can be shown and hidden, and the choice persists', async ({ page }) => {
    await openApp(page);
    const header = (name: string) => page.getByRole('columnheader', { name });
    await expect(header('Department')).toBeVisible();
    await expect(header('Campus')).toHaveCount(0);

    await page.getByTestId('columns-menu').click();
    await page.getByTestId('column-toggle-department').uncheck();
    await page.getByTestId('column-toggle-campus').check();
    await expect(header('Department')).toHaveCount(0);
    await expect(header('Campus')).toBeVisible();
    await expect(row(page, 'ISM6018-01-00').locator('[data-col="campus"]')).toHaveText('Sinchon Campus');
    await expect(header('Plan')).toBeVisible(); // the actions column cannot be hidden
    await expect(page.getByTestId('column-toggle-actions')).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId('course-row').first()).toBeVisible();
    await expect(header('Campus')).toBeVisible();
    await expect(header('Department')).toHaveCount(0);
  });

  test('sorting by a column header', async ({ page }) => {
    await openApp(page);
    const names = english.courses.filter(defaultVisible).map((c) => c.name).sort((a, b) => a.localeCompare(b));
    const firstName = page.getByTestId('course-row').first().locator('[data-col="name"]');
    await page.getByRole('columnheader', { name: 'Course' }).getByRole('button').click();
    await expect(page.getByRole('columnheader', { name: 'Course' })).toHaveAttribute('aria-sort', 'ascending');
    await expect(firstName).toContainText(names[0]);
    await page.getByRole('columnheader', { name: 'Course' }).getByRole('button').click();
    await expect(page.getByRole('columnheader', { name: 'Course' })).toHaveAttribute('aria-sort', 'descending');
    await expect(firstName).toContainText(names.at(-1)!);
  });

  test('sorting by time starts with the earliest course and keeps courses without a time last', async ({ page }) => {
    // every filter off: the English list has courses without a fixed time
    await openApp(page, {}, { filters: { exchangeOnly: false, categories: [], hideCancelled: false } });
    const unscheduled = english.courses.filter((c) => c.meetings.length === 0).length;
    expect(unscheduled).toBeGreaterThan(0);
    const key = (c: (typeof english.courses)[number]) => Math.min(...c.meetings.map((m) => m.day * 1440 + m.start));
    const earliest = Math.min(...english.courses.filter((c) => c.meetings.length > 0).map(key));
    const header = page.getByRole('columnheader', { name: 'Time' });
    const first = page.getByTestId('course-row').first();
    const firstKey = async () => {
      const id = await first.getAttribute('data-course-id');
      return key(english.courses.find((c) => c.id === id)!);
    };

    await header.getByRole('button').click();
    await expect(header).toHaveAttribute('aria-sort', 'ascending');
    await expect(first.locator('[data-col="time"]')).not.toContainText('No fixed time');
    expect(await firstKey()).toBe(earliest);

    await header.getByRole('button').click();
    await expect(header).toHaveAttribute('aria-sort', 'descending');
    await expect(first.locator('[data-col="time"]')).not.toContainText('No fixed time');
    expect(await firstKey()).toBe(Math.max(...english.courses.filter((c) => c.meetings.length > 0).map(key)));
  });

  test('fields changed after publication are marked', async ({ page }) => {
    await openApp(page);
    const changed = english.courses.filter(defaultVisible).find((c) => c.changed.room)!;
    await expect(row(page, changed.fullCode).locator('[data-col="room"]').getByTestId('changed-mark')).toHaveAttribute(
      'aria-label',
      'Room changed after publication',
    );
  });

  test('corrupt stored state falls back to the defaults', async ({ page }) => {
    await mockApi(page);
    await page.addInitScript((key) => {
      if (!sessionStorage.getItem('seeded')) {
        localStorage.setItem(key, '{"version":1,"term":{"year":"2026","semester":"20"},"filters":"nonsense","columns":[1,2],"plans":{"x":5},"sort":{');
        sessionStorage.setItem('seeded', '1');
      }
    }, STORAGE_KEY);
    await page.goto('/');
    // Unparseable JSON → defaults: the upcoming term, default filters.
    await expect(page.getByTestId('state-empty')).toBeVisible();
    await expect(page.getByTestId('filter-exchange')).toBeChecked();
  });
});
