/**
 * Node compile cache of the API and PDF worker images (AUT-4955): a start reads compiled code from
 * NODE_COMPILE_CACHE instead of compiling thousands of files again.
 *
 *   node scripts/image-compile-cache.mjs fill    writes the cache while the image is built
 *   node scripts/image-compile-cache.mjs check   fails when a start does not read its code from the cache
 *
 * Both start the real entry point without configuration: it loads all modules and then stops in
 * `validateEnv()`, before it opens a port or a connection. The start gets only the variables of
 * `startEnv()`, so the image build needs no database and no secrets.
 *
 * Node finds an entry by Node version, V8 flags, user id and file path and compares the source text.
 * So `fill` must run as the runtime user. A file without a matching entry is compiled as usual.
 */
import { spawnSync } from 'node:child_process';
import { isDirectRun } from './is-direct-run.mjs';

const MIN_ACCEPTED_SHARE = 0.95;
const START_TIMEOUT_MS = 120_000;

export function startEnv(env) {
  return {
    PATH: env.PATH,
    NODE_ENV: 'production',
    // Read while the modules load, never contacted.
    FRONTEND_URL: 'https://image-build.invalid',
    NODE_COMPILE_CACHE: env.NODE_COMPILE_CACHE,
    // Selects the entry point, see src/main.ts.
    ...(env.ACP_WORKER_MODE ? { ACP_WORKER_MODE: env.ACP_WORKER_MODE } : {}),
  };
}

/** Reads what Node logs with NODE_DEBUG_NATIVE=COMPILE_CACHE. */
export function readCacheLog(log) {
  const loaded = log.match(/^\[compile cache\] reading cache from /gm);
  const accepted = log.match(/^\[compile cache\] .* was accepted\b/gm);
  const counts = {
    loaded: loaded?.length ?? 0,
    accepted: accepted?.length ?? 0,
  };
  return {
    ...counts,
    ok:
      counts.accepted > 0 &&
      counts.accepted >= counts.loaded * MIN_ACCEPTED_SHARE,
  };
}

function startEntryPoint(extraEnv = {}) {
  const result = spawnSync(process.execPath, ['dist/main.js'], {
    cwd: new URL('..', import.meta.url),
    env: { ...startEnv(process.env), ...extraEnv },
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    timeout: START_TIMEOUT_MS,
  });
  const output = `${result.stdout}${result.stderr}`;
  if (result.error || !output.includes('EnvValidationError')) {
    throw new Error(
      `The start did not stop in validateEnv(): ${result.error?.message ?? output.slice(-4000)}`,
    );
  }
  return output;
}

function run(command) {
  if (!process.env.NODE_COMPILE_CACHE) {
    throw new Error('NODE_COMPILE_CACHE is not set');
  }
  if (command === 'fill') {
    startEntryPoint();
    return;
  }
  if (command !== 'check') {
    throw new Error('Usage: image-compile-cache.mjs fill|check');
  }
  const { loaded, accepted, ok } = readCacheLog(
    startEntryPoint({ NODE_DEBUG_NATIVE: 'COMPILE_CACHE' }),
  );
  const summary = `image-compile-cache: ${accepted} of ${loaded} files read from the cache`;
  if (!ok) throw new Error(summary);
  console.log(summary);
}

if (
  isDirectRun({
    moduleUrl: import.meta.url,
    moduleFilename: import.meta.filename,
    argv1: process.argv[1],
  })
) {
  run(process.argv[2]);
}
