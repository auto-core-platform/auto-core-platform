import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDbUrl, parsePrepareDbArgs } from './prepare-e2e-dbs.mjs';
import {
  loadE2eTimings,
  planE2eBatches,
  runBatchAcrossMidnight,
  testDays,
} from './run-e2e-batches.aut605.mjs';
import {
  assignBalancedE2eShard,
  buildListTestsArgs,
  chunkItems,
  discoverE2eBatches,
  parseDbUrlsOption,
  parseJestTestList,
  parseShardOption,
} from './run-e2e-batches.mjs';
import {
  isTimingSensitiveE2eSuite,
  timingSensitiveE2eSuiteSuffixes,
} from './run-e2e-isolated-suites.mjs';

test('chunks E2E files in order without dropping a partial final batch', () => {
  assert.deepEqual(chunkItems(['a', 'b', 'c', 'd', 'e'], 2), [
    ['a', 'b'],
    ['c', 'd'],
    ['e'],
  ]);
});

test('counts the day of the sites and the day in UTC', () => {
  assert.equal(
    testDays(new Date('2026-12-27T22:59:00Z')),
    '2026-12-27 2026-12-27',
  );
  assert.equal(
    testDays(new Date('2026-12-27T23:00:00Z')),
    '2026-12-28 2026-12-27',
  );
  assert.equal(
    testDays(new Date('2026-12-28T00:00:00Z')),
    '2026-12-28 2026-12-28',
  );
});

test('repeats a failed batch once, and only when the day changed while it ran', async () => {
  const run = async (days, results) => {
    let runs = 0;
    const status = await runBatchAcrossMidnight(
      async () => results[runs++],
      () => days.shift(),
    );
    return { status, runs };
  };
  assert.deepEqual(await run(['a', 'b'], [1, 0]), { status: 0, runs: 2 });
  assert.deepEqual(await run(['a', 'b'], [1, 1]), { status: 1, runs: 2 });
  assert.deepEqual(await run(['a', 'a'], [1, 0]), { status: 1, runs: 1 });
  assert.deepEqual(await run(['a', 'b'], [0, 1]), { status: 0, runs: 1 });
});

test('returns no batches when there are no E2E files', () => {
  assert.deepEqual(chunkItems([], 12), []);
});

test('discovers every backend E2E suite in sequential batches', async () => {
  const batches = await discoverE2eBatches();
  const files = batches.flat();

  assert.ok(files.length > 0);
  assert.ok(batches.every((batch) => batch.length <= 12));
  assert.ok(files.every((file) => file.endsWith('.e2e-spec.ts')));
});

test('preserves Jest test sequencer order when parsing its list', () => {
  assert.deepEqual(
    parseJestTestList(
      '/path/long-suite.e2e-spec.ts\n/path/short-suite.e2e-spec.ts\n',
    ),
    ['/path/long-suite.e2e-spec.ts', '/path/short-suite.e2e-spec.ts'],
  );
});

test('requires a positive integer batch size', () => {
  assert.throws(() => chunkItems(['a'], 0), RangeError);
  assert.throws(() => chunkItems(['a'], 1.5), RangeError);
});

test('parses a --shard=<index>/<count> option', () => {
  assert.deepEqual(parseShardOption(['--ci', '--shard=2/4']), {
    index: 2,
    count: 4,
  });
});

test('returns no shard when the option is absent', () => {
  assert.equal(parseShardOption([]), null);
  assert.equal(parseShardOption(['--ci', '--foo=bar']), null);
});

test('rejects a malformed or out-of-range shard option', () => {
  for (const option of [
    '--shard=0/4',
    '--shard=5/4',
    '--shard=1/0',
    '--shard=1',
    '--shard=a/b',
  ]) {
    assert.throws(() => parseShardOption([option]), RangeError, option);
  }
});

test('rejects a space-separated --shard value instead of running every suite', () => {
  assert.throws(() => parseShardOption(['--shard', '2/4']), RangeError);
});

test('names the shard when it discovers no suites', async () => {
  // A shard far beyond any realistic suite count is empty whatever the suite count is.
  await assert.rejects(
    () => discoverE2eBatches(12, { index: 100000, count: 100000 }),
    /shard 100000\/100000/,
  );
});

test('passes the shard to jest --listTests only when one is set', () => {
  assert.ok(!buildListTestsArgs().some((arg) => arg.startsWith('--shard')));
  assert.ok(buildListTestsArgs({ index: 3, count: 4 }).includes('--shard=3/4'));
});

test('shards cover every backend E2E suite exactly once', async () => {
  const everySuite = (await discoverE2eBatches()).flat().sort();
  const shardedSuites = [];

  for (let index = 1; index <= 4; index += 1) {
    const batches = await discoverE2eBatches(12, { index, count: 4 });
    assert.ok(batches.flat().length > 0, `shard ${index}/4 is empty`);
    shardedSuites.push(...batches.flat());
  }

  assert.deepEqual(shardedSuites.sort(), everySuite);
});

test('assignBalancedE2eShard covers every suite exactly once and separates heavy suites', async () => {
  const everySuite = (await discoverE2eBatches()).flat().sort();
  const weights = {
    'test/list-cursor-foundation.e2e-spec.ts': 40,
    'test/inventory-price-fence.e2e-spec.ts': 38,
    'test/inventory-count.e2e-spec.ts': 30,
    'test/tenant-isolation-regression.e2e-spec.ts': 25,
  };

  const shardedSuites = [];
  for (let index = 1; index <= 4; index += 1) {
    const slice = assignBalancedE2eShard(
      everySuite,
      { index, count: 4 },
      weights,
    );
    assert.ok(slice.length > 0);
    shardedSuites.push(...slice);
  }

  assert.equal(new Set(shardedSuites).size, everySuite.length);
  assert.deepEqual(shardedSuites.sort(), everySuite);

  const heavyBins = Object.keys(weights).map((key) => {
    for (let index = 1; index <= 4; index += 1) {
      const slice = assignBalancedE2eShard(
        everySuite,
        { index, count: 4 },
        weights,
      );
      if (
        slice.some((file) => file.replaceAll('\\', '/').endsWith(`/${key}`))
      ) {
        return index;
      }
    }
    return -1;
  });
  assert.deepEqual(heavyBins.sort(), [1, 2, 3, 4]);
});

test('shards cover every suite exactly once', async () => {
  const everySuite = (await discoverE2eBatches()).flat();
  const sortedSuites = [...everySuite].sort();
  const weights = loadE2eTimings();

  // The backend-e2e matrix sizes in .github/workflows/build.yaml: pull request and merge queue.
  for (const count of [6, 17]) {
    const shardedSuites = [];
    for (let index = 1; index <= count; index += 1) {
      const batches = planE2eBatches(everySuite, {
        shard: { index, count },
        weights,
      });
      shardedSuites.push(...batches.flat());
    }
    assert.deepEqual(shardedSuites.sort(), sortedSuites, `${count} shards`);
  }
});

test('the heaviest suite shares with the lightest, heavy and isolated suites run alone, longest batch first', () => {
  const weights = { a: 24, b: 1, c: 25, d: 20, e: 9, f: 90 };
  const suites = Object.keys(weights).map(
    (name) => `/r/test/${name}.e2e-spec.ts`,
  );
  const isolated = '/r/test/stock-transfer.e2e-spec.ts';
  const batches = planE2eBatches([...suites, isolated], {
    weights: Object.fromEntries(
      Object.entries(weights).map(([name, seconds]) => [
        `test/${name}.e2e-spec.ts`,
        seconds,
      ]),
    ),
  });

  assert.deepEqual(
    batches.map((batch) =>
      batch.map((file) =>
        file.slice('/r/test/'.length, -'.e2e-spec.ts'.length),
      ),
    ),
    [['f'], ['d', 'e'], ['c'], ['a', 'b'], ['stock-transfer']],
  );
});

test('timing sensitive suites exist, run in batches of their own and land on different shards', async () => {
  const everySuite = (await discoverE2eBatches()).flat();
  assert.equal(
    everySuite.filter(isTimingSensitiveE2eSuite).length,
    timingSensitiveE2eSuiteSuffixes.length,
  );

  const weights = loadE2eTimings();
  for (const count of [6, 17]) {
    const shards = Array.from({ length: count }, (_, index) =>
      planE2eBatches(everySuite, {
        shard: { index: index + 1, count },
        weights,
      }),
    );
    const own = shards.map((batches) =>
      batches.filter((batch) => batch.some(isTimingSensitiveE2eSuite)),
    );
    assert.ok(own.flat().every((batch) => batch.length === 1));
    assert.equal(
      own.filter((batches) => batches.length === 1).length,
      timingSensitiveE2eSuiteSuffixes.length,
    );
  }
});

test('names the shard when it plans no suites', () => {
  assert.throws(
    () => planE2eBatches([], { shard: { index: 2, count: 7 } }),
    /in shard 2\/7/,
  );
});

test('parseDbUrlsOption parses --db-urls flag and E2E_DATABASE_URLS env', () => {
  assert.deepEqual(
    parseDbUrlsOption(['--db-urls=postgres://a/1, postgres://a/2'], {}),
    ['postgres://a/1', 'postgres://a/2'],
  );
  assert.deepEqual(
    parseDbUrlsOption([], {
      E2E_DATABASE_URLS: 'postgres://b/1,postgres://b/2',
    }),
    ['postgres://b/1', 'postgres://b/2'],
  );
  assert.deepEqual(parseDbUrlsOption([], {}), []);
});

test('parsePrepareDbArgs parses --count and --prefix options and validates bounds', () => {
  assert.deepEqual(parsePrepareDbArgs([]), { count: 2, prefix: null });
  assert.deepEqual(parsePrepareDbArgs(['--count=4', '--prefix=e2e_db']), {
    count: 4,
    prefix: 'e2e_db',
  });
  assert.throws(() => parsePrepareDbArgs(['--count=0']), RangeError);
  assert.throws(() => parsePrepareDbArgs(['--count=17']), RangeError);
  assert.throws(() => parsePrepareDbArgs(['--count=abc']), RangeError);
});

test('buildDbUrl replaces database pathname cleanly', () => {
  assert.equal(
    buildDbUrl(
      'postgresql://postgres:postgres@127.0.0.1:5432/auto_core_test',
      'auto_core_test_shard_1',
    ),
    'postgresql://postgres:postgres@127.0.0.1:5432/auto_core_test_shard_1',
  );
});
