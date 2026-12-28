/** Suites that must run alone in their own Jest worker batch. */
export const isolatedE2eSuiteSuffixes = [
  // Ran out of the 3 GB heap as the second suite of a process, after aut644-core-charge (AUT-3844 CI).
  'german-register.e2e-spec.ts',
  'mcp-compliance-reads.aut605.e2e-spec.ts',
  'stock-transfer.e2e-spec.ts',
];

/**
 * Suites that check the duration of a request against a limit that a normal run comes close to. They run alone after
 * the parallel batches: next to three other workers a correct result can exceed the limit.
 */
export const timingSensitiveE2eSuiteSuffixes = [
  'open-workshop-order-import-large.e2e-spec.ts',
  'search.e2e-spec.ts',
];

export function isTimingSensitiveE2eSuite(file) {
  return timingSensitiveE2eSuiteSuffixes.some((suffix) => file.replaceAll('\\', '/').endsWith(`/${suffix}`));
}

/** From this weight (seconds) on, a suite gets its own batch: grouping it would only make a long batch longer. */
export const singleBatchMinWeight = 25;

/**
 * @param {string[]} testFiles absolute or relative paths from Jest listTests
 * @param {number} size batch size for shared suites
 * @param {(items: string[], size: number) => string[][]} chunkItems
 * @param {(file: string) => number} weightOf measured seconds of a suite
 * @returns {string[][]} batches, longest first, so that no worker starts a long batch at the end
 */
export function batchE2eSuitesWithIsolated(testFiles, size, chunkItems, weightOf) {
  const alone = [];
  const shared = [];
  for (const file of testFiles) {
    const isolated = isTimingSensitiveE2eSuite(file) || isolatedE2eSuiteSuffixes.some((suffix) => file.endsWith(suffix));
    if (isolated || weightOf(file) >= singleBatchMinWeight) {
      alone.push([file]);
    } else {
      shared.push(file);
    }
  }
  shared.sort((a, b) => weightOf(b) - weightOf(a));
  const batchWeight = (batch) => batch.reduce((total, file) => total + weightOf(file), 0);
  return [...alone, ...chunkItems(shared, size)].sort((a, b) => batchWeight(b) - batchWeight(a));
}
