// Playwright against the built server with an empty database (docs/05-test.md, E2E).
import { defineConfig } from '@playwright/test';
import { BASE_URL } from './support.ts';

// Tests, workers and server count days in the time zone of the browsers; on a runner in UTC they
// otherwise disagree with the browser between midnight and 01:00 Swiss time.
process.env.TZ = 'Europe/Zurich';

// The app area between the system bars of an Android phone with three-button navigation, as in the
// UI draft (docs/02-spec-ui.html, Design rules): 360 x 698 upright.
const phone = {
  viewport: { width: 360, height: 698 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
};
const desktop = { viewport: { width: 1280, height: 800 } };

// Flows prove their rules in Chromium on the phone. The other variants run only what depends on the
// browser or the format: layout (N), offline use (F10), the files of frame, photos, sync, release,
// devices and dialogs, and tests tagged @browsers (docs/05-test.md, Kinds of evidence). Playwright
// matches grep against the project, file and test title.
const BROWSERS =
  /@browsers|\bN\d|\bF10\.|(frame|photos|sync|release|devices|dialogs|layout)\.spec\.ts/;

export default defineConfig({
  testDir: '.',
  // The README screenshots are no test: only an explicit README_SHOTS=1 run creates them.
  testIgnore: process.env.README_SHOTS ? [] : ['readme.spec.ts'],
  outputDir: 'test-results',
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // Six in parallel, the WebKit phone tests on at most two; with three, long tests ran out of time.
  workers: 6,
  reporter: 'list',
  use: {
    baseURL: BASE_URL,
    locale: 'de-CH',
    timezoneId: 'Europe/Zurich',
    trace: 'retain-on-failure',
  },
  projects: [
    // Playwright starts the projects in this order: the slowest first, so it does not run alone at the end.
    { name: 'webkit-phone', grep: BROWSERS, workers: 2, use: { browserName: 'webkit', ...phone } },
    { name: 'chromium-phone', use: { browserName: 'chromium', ...phone } },
    { name: 'chromium-desktop', grep: BROWSERS, use: { browserName: 'chromium', ...desktop } },
    // Safari on the Mac (N5) only in the pipeline: locally it found nothing the other three
    // variants missed, and leaving it out saves a quarter of the run.
    ...(process.env.CI
      ? [
          {
            name: 'webkit-desktop',
            grep: BROWSERS,
            use: { browserName: 'webkit' as const, ...desktop },
          },
        ]
      : []),
  ],
});
