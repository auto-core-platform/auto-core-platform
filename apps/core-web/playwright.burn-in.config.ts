import { defineConfig } from '@playwright/test'
import baseConfig from './playwright.config'

// The web servers inherit it and mark /api responses that no mock answered, see vite-plugins/e2e-mark-unmocked-api.ts.
process.env.E2E_MARK_UNMOCKED_API = 'true'

/**
 * UI burn-in (.github/workflows/ui-burn-in.yaml): the normal config, but every test runs ten times without retries on a slowed
 * down page. scripts/run-burn-in.mjs starts it.
 */
export default defineConfig(baseConfig, {
  // Swaps '@playwright/test' for e2e-burn-in/throttled-test.ts, which slows the page down and records unmocked /api requests.
  tsconfig: './tsconfig.burn-in.json',
  repeatEach: 10,
  retries: 0,
  // Twice the normal limits, so that a slow but correct test passes. A one-off check fails no matter how long the limits are.
  timeout: 60_000,
  expect: { timeout: 10_000 },
  // Ends the run before the job times out, so that the summary is still written. It names the tests that did not run.
  globalTimeout: 15 * 60_000,
  // No trace: recording ten passing runs of every test costs more than the tests. Failures keep a screenshot and page snapshot.
  use: { trace: 'off', screenshot: 'only-on-failure' },
  reporter: [
    ['list'],
    ['html', { open: 'never' }],
    ['./e2e-burn-in/reporter.mjs', { outputFile: 'burn-in-results.json' }],
  ],
})
