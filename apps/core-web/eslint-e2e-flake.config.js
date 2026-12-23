import playwright from 'eslint-plugin-playwright'
import tseslint from 'typescript-eslint'
import { defineConfig } from 'eslint/config'
import { e2eFlakeRules } from './eslint-e2e-flake-rules.js'

/**
 * Rules against flaky Playwright specs. Not part of `npm run lint`: old findings live in tools/e2e-flake-baseline.json, so
 * run it through `npm run e2e-flake:check` (repo root). Only rules that prevent flakiness belong here, no style rules.
 */
export default defineConfig([
  {
    files: ['e2e/**/*.ts'],
    languageOptions: { parser: tseslint.parser },
    // An exception goes into the reviewed baseline, not into a comment.
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
    plugins: { playwright, 'e2e-flake': { rules: e2eFlakeRules } },
    rules: {
      'e2e-flake/no-one-off-geometry': 'error',
      'e2e-flake/no-one-off-capture': 'error',
      'playwright/missing-playwright-await': 'error',
      'playwright/prefer-web-first-assertions': 'error',
      'playwright/no-wait-for-timeout': 'error',
      'playwright/no-networkidle': 'error',
    },
  },
  {
    // Helpers too: they can pass the plain `test` on.
    files: ['e2e/**/*.ts'],
    // Screenshot and perf specs run in their own projects and answer the API themselves. The fixture wraps the plain `test`.
    ignores: ['e2e/visual/**', 'e2e/perf/**', 'e2e/fixtures/test.ts'],
    rules: { 'e2e-flake/strict-test-import': 'error' },
  },
])
