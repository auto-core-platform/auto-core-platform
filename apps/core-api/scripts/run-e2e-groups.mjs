/**
 * Suites that launch a real Chromium; CI runs them on the Playwright image and all others without a
 * browser. Documents are rendered with Typst (ADR-0055), so only the browser service itself is left.
 */
export const browserE2eSuiteSuffixes = [
  'test/playwright-browser-cold-start.e2e-spec.ts',
];

export function parseGroupOption(args) {
  const option = args.find(
    (arg) => arg === '--group' || arg.startsWith('--group='),
  );
  if (option === undefined) {
    return null;
  }
  const group = option.slice('--group='.length);
  if (group !== 'browser' && group !== 'api') {
    throw new RangeError(
      `Invalid ${option}: expected --group=browser or --group=api.`,
    );
  }
  return group;
}

/**
 * @param {string[]} testFiles paths from Jest listTests
 * @param {'browser' | 'api' | null} group null keeps every suite
 */
export function selectE2eGroup(
  testFiles,
  group,
  browserSuffixes = browserE2eSuiteSuffixes,
) {
  if (!group) {
    return [...testFiles];
  }
  const isBrowserSuite = (file) =>
    browserSuffixes.some((suffix) =>
      file.replaceAll('\\', '/').endsWith(`/${suffix}`),
    );
  const missing = browserSuffixes.filter(
    (suffix) =>
      !testFiles.some((file) =>
        file.replaceAll('\\', '/').endsWith(`/${suffix}`),
      ),
  );
  if (missing.length > 0) {
    throw new Error(
      `Browser E2E suites without a file on disk: ${missing.join(', ')}`,
    );
  }
  return testFiles.filter(
    (file) => isBrowserSuite(file) === (group === 'browser'),
  );
}
