import { defineConfig, devices } from '@playwright/test';

// Opt-in end-to-end run against the real stack: the built app served by the real
// server, which talks to Yonsei (through its disk cache). Nothing is mocked.
//   LIVE=1 npm run test:e2e:live
const PORT = Number(process.env.PORT ?? 8787);
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  testMatch: /live\.spec\.ts/,
  outputDir: './test-results',
  workers: 1,
  retries: 0,
  reporter: [['list']],
  // An uncached term is one slow request to Yonsei (10–30 s), the details a few more.
  timeout: 180_000,
  expect: { timeout: 90_000 },
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1600, height: 1000 },
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    locale: 'en-GB',
    timezoneId: 'Asia/Seoul',
    colorScheme: 'light',
  },
  // Without LIVE=1 the spec skips itself, so no server is needed.
  webServer: process.env.LIVE
    ? {
        command: 'npm --prefix ../server start',
        url: `${BASE_URL}/`,
        reuseExistingServer: true,
        timeout: 60_000,
      }
    : undefined,
});
