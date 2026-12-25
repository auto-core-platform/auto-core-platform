/** Suites that must run alone in their own Jest worker batch. */
export const isolatedE2eSuiteSuffixes = [
  'mcp-compliance-reads.aut605.e2e-spec.ts',
  'stock-transfer.e2e-spec.ts',
];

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
    const isolated = isolatedE2eSuiteSuffixes.some((suffix) => file.endsWith(suffix));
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
