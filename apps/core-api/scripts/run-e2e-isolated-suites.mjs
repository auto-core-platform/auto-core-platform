/** Suites that must run alone in their own Jest worker batch. */
export const isolatedE2eSuiteSuffixes = [
  // Both cases of a full 3 GB heap had this suite in the process (german-register, platform-tenant-invite).
  'aut644-core-charge.e2e-spec.ts',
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
 * Groups suites so that the heaviest shares its process with the lightest: heavy suites also use the most memory,
 * and two of them together can fill the heap.
 * @param {string[]} sorted heaviest suite first
 * @param {number} size largest number of suites per batch
 */
function balanceBatches(sorted, size) {
  const count = Math.ceil(sorted.length / size);
  const batches = Array.from({ length: count }, () => []);
  for (const [index, file] of sorted.entries()) {
    const position = index % count;
    const forward = Math.floor(index / count) % 2 === 0;
    batches[forward ? position : count - 1 - position].push(file);
  }
  return batches;
}

/**
 * @param {string[]} testFiles absolute or relative paths from Jest listTests
 * @param {number} size batch size for shared suites
 * @param {(file: string) => number} weightOf measured seconds of a suite
 * @returns {string[][]} batches, longest first, so that no worker starts a long batch at the end
 */
export function batchE2eSuitesWithIsolated(testFiles, size, weightOf) {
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
  return [...alone, ...balanceBatches(shared, size)].sort((a, b) => batchWeight(b) - batchWeight(a));
}
