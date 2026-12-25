/** Every unit test of the app. The projects 'web' and 'web-forks' in vitest.config.ts share these files. */
export const SRC_TEST_FILES = 'src/**/*.{test,spec}.{ts,tsx}'

/**
 * Test files that fail in the vm context of project 'web' (pool 'vmForks') and run in 'web-forks' instead. There `window` is the jsdom window
 * itself: its fixed properties cannot be stubbed, and it lacks the globals of Node that jsdom does not implement.
 */
export const FORKS_FILES = [
  // stubs window.location
  'src/features/tyre-qr/TyreLabelScannerSheet.test.tsx',
  'src/hooks/autosave-leave.test.ts',
  'src/pages/LoginPage.i18n.test.tsx',
  'src/pages/LoginPage.test.tsx',
  // stubs window.matchMedia
  'src/components/navigation/NavUser.test.tsx',
  'src/components/theme/AppThemeProvider.test.tsx',
  'src/components/ui/sonner.test.tsx',
  'src/features/workshop/check-in/print-pdf.test.ts',
  // needs ReadableStream or TextDecoderStream
  'src/api/search.test.ts',
  'src/components/global-search/GlobalSearchDialog.preselect.test.tsx',
  'src/hooks/useGlobalSearch.test.tsx',
  // needs crypto.subtle
  'src/api/useAccountingExports.test.ts',
  'src/features/public-booking/altcha-solver.test.ts',
  // needs performance.getEntriesByType (its tests pass without it, but Sentry then leaves unhandled rejections that fail the run)
  'src/app/sentry-route-transaction.test.tsx',
]
