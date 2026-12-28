import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  batchE2eSuitesWithIsolated,
  isTimingSensitiveE2eSuite,
} from './run-e2e-isolated-suites.mjs';
import {
  assignBalancedE2eShard,
  buildListTestsArgs,
  chunkItems,
  defaultE2eSuiteWeight,
  normalizeE2eSuiteKey,
  parseDbUrlsOption,
  parseJestTestList,
  parseShardOption,
  runCliEntrypoint,
  runJestBatchesSequentially,
} from './run-e2e-batches.mjs';

// The heap of a Jest process grows with every suite it runs: a third suite reached the 3 GB limit
// (AUT-4712), and CI runs four processes on a 16 GB runner, so the limit cannot grow.
const batchSize = 2;

// The databases per shard in CI. While a timing sensitive suite runs, the other workers stand still.
const ciWorkers = 4;

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const apiDirectory = path.dirname(scriptDirectory);
const timingsPath = path.join(scriptDirectory, 'e2e-suite-timings.json');
const jestCacheDir = path.resolve(apiDirectory, '.jest-cache');

export function loadE2eTimings() {
  try {
    return JSON.parse(readFileSync(timingsPath, 'utf8'));
  } catch {
    return {};
  }
}

function assertListedTestsSucceeded(listedTests) {
  if (listedTests.error) {
    throw listedTests.error;
  }
  if (listedTests.status !== 0) {
    throw new Error(
      listedTests.stderr || 'Jest could not list backend E2E suites.',
    );
  }
}

function listAllE2eSuites() {
  const listedTests = spawnSync(process.execPath, buildListTestsArgs(null), {
    cwd: apiDirectory,
    encoding: 'utf8',
  });
  assertListedTestsSucceeded(listedTests);
  return parseJestTestList(listedTests.stdout);
}

export function planE2eBatches(
  suites,
  { shard = null, weights = {}, size = batchSize } = {},
) {
  const weightOf = (file) =>
    weights[normalizeE2eSuiteKey(file)] ?? defaultE2eSuiteWeight;
  const shardWeights = { ...weights };
  for (const file of suites.filter(isTimingSensitiveE2eSuite)) {
    shardWeights[normalizeE2eSuiteKey(file)] = weightOf(file) * ciWorkers;
  }
  const testFiles = assignBalancedE2eShard(suites, shard, shardWeights);
  if (testFiles.length === 0) {
    const shardLabel = shard ? ` in shard ${shard.index}/${shard.count}` : '';
    throw new Error(
      `Jest did not discover any backend E2E suites${shardLabel}.`,
    );
  }
  return batchE2eSuitesWithIsolated(testFiles, size, chunkItems, weightOf);
}

function buildJestBatchArgs(jestPath, batch) {
  return [
    '--max-old-space-size=3072',
    '--experimental-vm-modules',
    jestPath,
    '--config',
    './test/jest-e2e.json',
    '--cacheDirectory',
    jestCacheDir,
    '--ci',
    '--runInBand',
    '--runTestsByPath',
    ...batch,
  ];
}

function pipePrefixedLines(stream, dest, workerLabel) {
  let buffer = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    const lines = `${buffer}${chunk}`.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      dest.write(`[${workerLabel}] ${line}\n`);
    }
  });
  stream.on('end', () => {
    if (buffer.length > 0) {
      dest.write(`[${workerLabel}] ${buffer}\n`);
    }
  });
}

function runBatchAsync(jestPath, batch, env, workerLabel) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, buildJestBatchArgs(jestPath, batch), {
      cwd: apiDirectory,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    pipePrefixedLines(child.stdout, process.stdout, workerLabel);
    pipePrefixedLines(child.stderr, process.stderr, workerLabel);
    child.on('error', reject);
    child.on('close', (code) => resolve(code === 0 ? 0 : (code ?? 1)));
  });
}

/** The calendar days the tests count in: the day of the sites and the day in UTC. */
export function testDays(now = new Date()) {
  return ['Europe/Vienna', 'UTC']
    .map((timeZone) =>
      new Intl.DateTimeFormat('en-CA', { timeZone }).format(now),
    )
    .join(' ');
}

/**
 * Runs a batch once more when it failed while a day ended. A suite reads "today" when it starts, so after
 * midnight its expectations and its open registers belong to yesterday. Any other failure stays a failure.
 */
export async function runBatchAcrossMidnight(runBatch, days = testDays) {
  const startedOn = days();
  const status = await runBatch();
  if (status === 0 || days() === startedOn) return status;
  console.log('The day changed while this batch ran. Running it once more.');
  return runBatch();
}

function nextPendingBatch(batches, state) {
  if (state.failureCode || state.nextIndex >= batches.length) {
    return null;
  }
  const batchIndex = state.nextIndex;
  state.nextIndex += 1;
  return { batchIndex, batch: batches[batchIndex] };
}

function recordWorkerFailure(state, status) {
  if (status !== 0 && !state.failureCode) {
    state.failureCode = status;
  }
}

async function runDbWorker(workerIdx, dbUrl, jestPath, batches, state) {
  const workerLabel = `db-${workerIdx + 1}`;
  const workerEnv = { ...process.env, DATABASE_URL: dbUrl };
  let next = nextPendingBatch(batches, state);

  while (next) {
    console.log(
      `[${workerLabel}] Running backend E2E batch ${next.batchIndex + 1}/${batches.length} (${next.batch.length} suites).`,
    );
    const { batch } = next;
    const status = await runBatchAcrossMidnight(() =>
      runBatchAsync(jestPath, batch, workerEnv, workerLabel),
    );
    recordWorkerFailure(state, status);
    next = nextPendingBatch(batches, state);
  }
}

async function runBatchedE2eParallel(jestPath, batches, dbUrls) {
  const state = { nextIndex: 0, failureCode: 0 };
  await Promise.all(
    dbUrls.map((dbUrl, idx) =>
      runDbWorker(idx, dbUrl, jestPath, batches, state),
    ),
  );
  if (state.failureCode !== 0) {
    process.exit(state.failureCode);
  }
}

function formatRunBanner(suiteCount, shard, dbCount) {
  const shardLabel = shard ? ` in shard ${shard.index}/${shard.count}` : '';
  const workerNote = dbCount >= 2 ? ` across ${dbCount} DB workers` : '';
  return `Backend E2E: ${suiteCount} suites${shardLabel}${workerNote}.`;
}

async function runBatchedE2e() {
  const args = process.argv.slice(2);
  const shard = parseShardOption(args);
  const dbUrls = parseDbUrlsOption(args, process.env);
  const batches = planE2eBatches(listAllE2eSuites(), {
    shard,
    weights: loadE2eTimings(),
  });
  const suiteCount = batches.reduce((total, batch) => total + batch.length, 0);
  console.log(formatRunBanner(suiteCount, shard, dbUrls.length));
  const jestPath = path.resolve(
    apiDirectory,
    '../../node_modules/jest/bin/jest.js',
  );

  if (dbUrls.length >= 2) {
    const isTimingSensitive = (batch) => batch.some(isTimingSensitiveE2eSuite);
    await runBatchedE2eParallel(
      jestPath,
      batches.filter((batch) => !isTimingSensitive(batch)),
      dbUrls,
    );
    await runBatchedE2eParallel(
      jestPath,
      batches.filter(isTimingSensitive),
      dbUrls.slice(0, 1),
    );
    return;
  }

  const childEnv =
    dbUrls.length === 1
      ? { ...process.env, DATABASE_URL: dbUrls[0] }
      : process.env;
  runJestBatchesSequentially(
    batches,
    (batch) => buildJestBatchArgs(jestPath, batch),
    childEnv,
  );
}

runCliEntrypoint(import.meta.url, runBatchedE2e);
