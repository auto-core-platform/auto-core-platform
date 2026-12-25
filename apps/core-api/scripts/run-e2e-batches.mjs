import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packWeightedShards, parseShardSpec } from '../../../tools/ci-shard-lib.mjs';

const batchSize = 12;
const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const apiDirectory = path.dirname(scriptDirectory);

export function chunkItems(items, size) {
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError('Batch size must be a positive integer.');
  }

  const batches = [];
  for (let index = 0; index < items.length; index += size) {
    batches.push(items.slice(index, index + size));
  }
  return batches;
}

export function parseJestTestList(output) {
  return output.split(/\r?\n/).map((file) => file.trim()).filter(Boolean);
}

export function parseShardOption(args) {
  const option = args.find((arg) => arg === '--shard' || arg.startsWith('--shard='));
  return option === undefined ? null : parseShardSpec(option);
}

export function normalizeE2eSuiteKey(filePath) {
  const normalized = filePath.replaceAll('\\', '/');
  const idx = normalized.lastIndexOf('/test/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

/** Seconds assumed for a suite without an entry in e2e-suite-timings.json, about the average suite. */
export const defaultE2eSuiteWeight = 11;

/**
 * Assigns backend E2E suites across `shard.count` shards using deterministic LPT greedy
 * bin-packing so heavy suites land on separate shards.
 */
export function assignBalancedE2eShard(
  testFiles,
  shard,
  weights = {},
  defaultWeight = defaultE2eSuiteWeight,
) {
  if (!shard) {
    return [...testFiles];
  }
  const bins = packWeightedShards(testFiles, shard.count, normalizeE2eSuiteKey, weights, defaultWeight);
  return bins[shard.index - 1] ?? [];
}

export function parseDbUrlsOption(args = [], env = process.env) {
  const flag = args.find((arg) => arg.startsWith('--db-urls='));
  const raw = flag ? flag.slice('--db-urls='.length) : (env.E2E_DATABASE_URLS ?? '');
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function buildListTestsArgs(shard = null) {
  const jestPath = path.resolve(apiDirectory, '../../node_modules/jest/bin/jest.js');
  return [
    '--experimental-vm-modules',
    jestPath,
    '--config',
    './test/jest-e2e.json',
    '--ci',
    '--runInBand',
    '--listTests',
    ...(shard ? [`--shard=${shard.index}/${shard.count}`] : []),
  ];
}

export async function discoverE2eBatches(size = batchSize, shard = null) {
  const listedTests = spawnSync(process.execPath, buildListTestsArgs(shard), {
    cwd: apiDirectory,
    encoding: 'utf8',
  });

  if (listedTests.error) {
    throw listedTests.error;
  }
  if (listedTests.status !== 0) {
    throw new Error(listedTests.stderr || 'Jest could not list backend E2E suites.');
  }

  const testFiles = parseJestTestList(listedTests.stdout);

  if (testFiles.length === 0) {
    const scope = shard ? ` in shard ${shard.index}/${shard.count}` : '';
    throw new Error(`Jest did not discover any backend E2E suites${scope}.`);
  }

  return chunkItems(testFiles, size);
}

function assertBatchSucceeded(result) {
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

export function runJestBatchesSequentially(batches, buildArgs, childEnv = process.env) {
  for (const [index, batch] of batches.entries()) {
    console.log(
      `Running backend E2E batch ${index + 1}/${batches.length} (${batch.length} suites).`,
    );
    const result = spawnSync(
      process.execPath,
      buildArgs(batch),
      { cwd: apiDirectory, env: childEnv, stdio: 'inherit' },
    );
    assertBatchSucceeded(result);
  }
}

export function runCliEntrypoint(metaUrl, runFn) {
  if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(metaUrl)) {
    runFn().catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
  }
}

function buildDefaultBatchArgs(jestPath, batch) {
  return [
    '--max-old-space-size=6144',
    '--experimental-vm-modules',
    jestPath,
    '--config',
    './test/jest-e2e.json',
    '--ci',
    '--runInBand',
    '--runTestsByPath',
    ...batch,
  ];
}

async function runBatchedE2e() {
  const shard = parseShardOption(process.argv.slice(2));
  const batches = await discoverE2eBatches(batchSize, shard);
  const suiteCount = batches.reduce((total, batch) => total + batch.length, 0);
  const shardLabel = shard ? ` in shard ${shard.index}/${shard.count}` : '';
  console.log(`Backend E2E: ${suiteCount} suites${shardLabel}.`);
  const jestPath = path.resolve(apiDirectory, '../../node_modules/jest/bin/jest.js');
  runJestBatchesSequentially(batches, (batch) => buildDefaultBatchArgs(jestPath, batch), process.env);
}

runCliEntrypoint(import.meta.url, runBatchedE2e);
