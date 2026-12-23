import playwright from 'eslint-plugin-playwright'
import tseslint from 'typescript-eslint'
import { defineConfig } from 'eslint/config'
import { e2eFlakeRules } from './eslint-e2e-flake-rules.js'

/**
 * Rules against flaky Playwright specs. Not part of `npm run lint`: old specs still have findings, so run it
 * through `npm run e2e-flake:check -- --base main` (repo root), which reports only what a change adds. Only rules that prevent flakiness belong here, no style rules.
 */
export default defineConfig([
  {
    // Every extension that Playwright runs.
    files: ['e2e/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'],
    languageOptions: { parser: tseslint.parser },
    // No exceptions by comment: fix the test, or improve the rule here.
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
    plugins: { playwright, 'e2e-flake': { rules: e2eFlakeRules } },
    rules: {
      'e2e-flake/no-one-off-geometry': 'error',
      'e2e-flake/no-one-off-capture': 'error',
      'e2e-flake/no-one-off-branch': 'error',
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
