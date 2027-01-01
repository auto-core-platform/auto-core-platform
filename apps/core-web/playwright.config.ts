import { defineConfig, devices } from '@playwright/test';

const isCI = !!process.env.CI
/* Optional local override for agent VMs whose preinstalled Chromium differs from @playwright/test. Unset in CI. */
const chromiumExecutablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
const blobFileName = process.env.PLAYWRIGHT_BLOB_FILE || 'attempt-1.zip'
/* Set by the full E2E run: per-attempt JSON timings that scripts/update-e2e-shard-weights.mjs turns into shard weights. */
const timingsDir = process.env.PLAYWRIGHT_TIMINGS_DIR

/* Project routing. Each spec runs in exactly one project; chromium excludes the files the other projects own. */
/** login.spec.ts and friends rewrite dev-server modules (or need the real login form), so they run on the dev server. */
const DEV_SERVER_SPECS = /(?:^|[\\/])(?:login|landing-demo-email-link|i18n-en-login|login-smoke)\.spec\.ts$/
/** pwa-shell.spec.ts needs the real production build (`npm run build:pwa`): the service worker is not registered in the e2e bundle. */
const PWA_SPECS = /(?:^|[\\/])pwa-shell\.spec\.ts$/
/** Advisory screenshot suite (AUT-657), its own `visual` project under e2e/visual. */
const VISUAL_SPECS = /\.visual\.spec\.ts$/
/** Advisory perf harness (AUT-2268), its own `perf` project under e2e/perf; run with `npm run test:perf`. */
const PERF_SPECS = /\.perf\.spec\.ts$/

/**
 * For all three web servers: answer the background requests of the app shell and mark the other /api responses, see
 * vite-plugins/e2e-shell-api-defaults.ts and vite-plugins/e2e-mark-unmocked-api.ts.
 */
const WEB_SERVER_ENV = { E2E_SHELL_API_DEFAULTS: 'true', E2E_MARK_UNMOCKED_API: 'true' }

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  testDir: './e2e',
  /* Run tests in files in parallel */
  fullyParallel: true,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: isCI,
  /* Retry once on CI. A test that only passes on the retry is reported as flaky and must be fixed. */
  retries: isCI ? 1 : 0,
  /* Each CI shard runs on a 4-vCPU runner, so run four browsers per shard. */
  workers: isCI ? 4 : undefined,
  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: isCI
    ? [
        ['list'],
        ['html', { open: 'never' }],
        ['blob', { outputDir: 'blob-report', fileName: blobFileName }],
        ...(timingsDir
          ? [['json', { outputFile: `${timingsDir}/${blobFileName.replace(/\.zip$/, '')}.json` }] as const]
          : []),
      ]
    : 'html',
  /* Only the visual project calls toHaveScreenshot. 1% pixel tolerance absorbs anti-aliasing noise, not layout changes. */
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled', caret: 'hide' } },
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: 'http://localhost:5174',

    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: 'on-first-retry',
    ...(chromiumExecutablePath ? { launchOptions: { executablePath: chromiumExecutablePath } } : {}),
  },

  /* Configure projects for major browsers */
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      // Everything except the specs that the dev-server, pwa and visual projects below own.
      testIgnore: [DEV_SERVER_SPECS, PWA_SPECS, VISUAL_SPECS, PERF_SPECS],
      // Titles tagged @mobile run in the chromium-mobile project below.
      grepInvert: /@mobile/,
    },
    {
      // AUT-1129: phone-sized touch viewport for keyboard and pinned-footer checks. Playwright cannot raise the iOS keyboard.
      name: 'chromium-mobile',
      use: { ...devices['Desktop Chrome'], viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true },
      // Any spec can opt in: a test or describe tagged @mobile runs here and is skipped by chromium.
      grep: /@mobile/,
    },
    {
      name: 'chromium-dev-server',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:5175' },
      testMatch: DEV_SERVER_SPECS,
    },
    {
      name: 'chromium-pwa',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:5176' },
      testMatch: PWA_SPECS,
    },
    {
      // AUT-657: advisory screenshot suite. Run it with `npm run test:visual`; `test:e2e` selects the four projects above.
      // Baselines come from Linux Chromium in the CI image (mcr.microsoft.com/playwright), see e2e/README.md.
      name: 'visual',
      testDir: './e2e/visual',
      testMatch: VISUAL_SPECS,
      // A retry would hide a flaky screenshot, so this project never retries.
      retries: 0,
      snapshotPathTemplate: '{testDir}/__screenshots__/{arg}{ext}',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        locale: 'de-AT',
        timezoneId: 'Europe/Vienna',
        colorScheme: 'light',
        reducedMotion: 'reduce',
      },
    },
    {
      name: 'perf',
      testDir: './e2e/perf',
      testMatch: PERF_SPECS,
      retries: 0,
      workers: 1,
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  /* Serve the production bundle that `npm run build:e2e` writes (`npm run test:e2e` builds it first). */
  /* --bypass-lock: Vite allows only one server per command and mode in a folder, but these run side by side (and next to `npm run dev`). */
  webServer: [
    {
      command: 'vite preview --outDir dist-e2e --port 5174 --strictPort --bypass-lock',
      url: 'http://localhost:5174',
      env: WEB_SERVER_ENV,
      reuseExistingServer: !isCI,
      cwd: './',
    },
    {
      command: 'vite preview --outDir dist-pwa --port 5176 --strictPort --bypass-lock',
      url: 'http://localhost:5176',
      env: WEB_SERVER_ENV,
      reuseExistingServer: !isCI,
      cwd: './',
    },
    {
      command:
        'cross-env VITE_FIREBASE_API_KEY=e2e-fake-key VITE_FIREBASE_AUTH_DOMAIN=e2e.invalid VITE_FIREBASE_PROJECT_ID=e2e VITE_FIREBASE_APP_ID=1:1:web:e2e VITE_E2E_SKIP_AUTH=true VITE_FEATURE_AGENT_SUPERVISION=true VITE_APP_VERSION=v1.0.0-e2e vite --port 5175 --strictPort --bypass-lock',
      url: 'http://localhost:5175',
      env: WEB_SERVER_ENV,
      reuseExistingServer: !isCI,
      cwd: './',
    },
  ],
});
