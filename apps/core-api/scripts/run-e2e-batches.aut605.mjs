import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { batchE2eSuitesWithIsolated } from './run-e2e-isolated-suites.mjs';
import {
  assignBalancedE2eShard,
  buildListTestsArgs,
  chunkItems,
  parseDbUrlsOption,
  parseJestTestList,
  parseShardOption,
} from './run-e2e-batches.mjs';

const batchSize = 12;

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const apiDirectory = path.dirname(scriptDirectory);
const timingsPath = path.join(scriptDirectory, 'e2e-suite-timings.json');
const jestCacheDir = path.resolve(apiDirectory, '.jest-cache');

function loadE2eTimings() {
  try {
    return JSON.parse(readFileSync(timingsPath, 'utf8'));
  } catch {
    return {};
  }
}

async function discoverE2eBatchesWithIsolated(size = batchSize, shard = null) {
  const listedTests = spawnSync(process.execPath, buildListTestsArgs(null), {
    cwd: apiDirectory,
    encoding: 'utf8',
  });

  if (listedTests.error) {
    throw listedTests.error;
  }
  if (listedTests.status !== 0) {
    throw new Error(listedTests.stderr || 'Jest could not list backend E2E suites.');
  }

  const allTestFiles = parseJestTestList(listedTests.stdout);
  const timings = loadE2eTimings();
  const testFiles = assignBalancedE2eShard(allTestFiles, shard, timings);
  if (testFiles.length === 0) {
    const scope = shard ? ` in shard ${shard.index}/${shard.count}` : '';
    throw new Error(`Jest did not discover any backend E2E suites${scope}.`);
  }

  return batchE2eSuitesWithIsolated(testFiles, size, chunkItems);
}

function buildJestBatchArgs(jestPath, batch) {
  return [
    '--max-old-space-size=6144',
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

function runBatchAsync(jestPath, batch, env, workerLabel) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, buildJestBatchArgs(jestPath, batch), {
      cwd: apiDirectory,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const pipeLines = (stream, dest) => {
      let buffer = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        buffer += chunk;
        const lines = buffer.split('\n');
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
    };

    pipeLines(child.stdout, process.stdout);
    pipeLines(child.stderr, process.stderr);

    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0) {
        resolve(0);
      } else {
        resolve(code ?? (signal ? 1 : 1));
      }
    });
  });
}

async function runBatchedE2eParallel(jestPath, batches, dbUrls) {
  let nextIndex = 0;
  let failureCode = 0;

  const workers = dbUrls.map(async (dbUrl, workerIdx) => {
    const workerLabel = `db-${workerIdx + 1}`;
    const workerEnv = { ...process.env, DATABASE_URL: dbUrl };

    while (!failureCode) {
      const batchIndex = nextIndex;
      if (batchIndex >= batches.length) {
        break;
      }
      nextIndex += 1;

      const batch = batches[batchIndex];
      console.log(
        `[${workerLabel}] Running backend E2E batch ${batchIndex + 1}/${batches.length} (${batch.length} suites).`,
      );
      const status = await runBatchAsync(jestPath, batch, workerEnv, workerLabel);
      if (status !== 0 && !failureCode) {
        failureCode = status;
        break;
      }
    }
  });

  await Promise.all(workers);
  if (failureCode !== 0) {
    process.exit(failureCode);
  }
}

async function runBatchedE2e() {
  const args = process.argv.slice(2);
  const shard = parseShardOption(args);
  const dbUrls = parseDbUrlsOption(args, process.env);
  const batches = await discoverE2eBatchesWithIsolated(batchSize, shard);
  const suiteCount = batches.reduce((total, batch) => total + batch.length, 0);
  const shardLabel = shard ? ` in shard ${shard.index}/${shard.count}` : '';
  const workerNote = dbUrls.length >= 2 ? ` across ${dbUrls.length} DB workers` : '';
  console.log(`Backend E2E: ${suiteCount} suites${shardLabel}${workerNote}.`);
  const jestPath = path.resolve(apiDirectory, '../../node_modules/jest/bin/jest.js');

  if (dbUrls.length >= 2) {
    await runBatchedE2eParallel(jestPath, batches, dbUrls);
    return;
  }

  const childEnv = dbUrls.length === 1 ? { ...process.env, DATABASE_URL: dbUrls[0] } : process.env;
  for (const [index, batch] of batches.entries()) {
    console.log(
      `Running backend E2E batch ${index + 1}/${batches.length} (${batch.length} suites).`,
    );
    const result = spawnSync(
      process.execPath,
      buildJestBatchArgs(jestPath, batch),
      { cwd: apiDirectory, env: childEnv, stdio: 'inherit' },
    );

    if (result.error) {
      throw result.error;
    }
    if (result.status !== 0) {
      process.exit(result.status ?? 1);
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runBatchedE2e().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
