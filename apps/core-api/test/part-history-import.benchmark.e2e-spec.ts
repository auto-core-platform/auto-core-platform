// Keep this file below 1,256 bytes: Jest then runs it last, and its data slows no other benchmark.
import { setupPartHistoryImportBenchmark } from './support/part-history-import-benchmark.js';

describe('Part history import benchmark (AUT-4904)', () => {
  const bench = setupPartHistoryImportBenchmark();

  it('WHEN 100,000 months are imported THEN no worker call takes longer than 60 s', async () => {
    const result = await bench.run();
    console.log(`AUT-4904 ${JSON.stringify(result)}`);

    // A dry run inside the upload request needs no worker calls.
    expect(result.dryRunCalls).toBeGreaterThanOrEqual(bench.minDryRunCalls);
    expect(result.totals).toMatchObject({ create: bench.rows, error: 0 });
    expect(result.storedMonths).toBeGreaterThan(0);
    expect(result.longestCallMs).toBeLessThan(60_000);
  }, 900_000);
});
