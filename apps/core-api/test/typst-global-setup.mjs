/**
 * Installs the pinned Typst toolchain once before a run of Vitest or Jest, so that specs can render
 * documents. The sandbox launcher needs a C compiler; the Playwright container of the
 * CI e2e job ships none. CI restores the finished toolchain from its cache; only when that
 * is empty is the compiler added there (CI containers running as root only).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const lock = join(tmpdir(), 'acp-typst-setup.lock');
const lockOwner = join(lock, 'pid');
/** Only for a lock without an owner: its process died between the two writes in `tryLock`. */
const OWNERLESS_LOCK_MS = 60_000;
/** Whatever the holder does by then, waiting longer only hides the problem. */
const MAX_LOCK_MS = 20 * 60_000;

const installScript = (...args) => [
  process.execPath,
  ['scripts/install-typst.mjs', ...args],
];

const needsCompiler = () =>
  execFileSync(...installScript('--needs-compiler'), {
    cwd: appRoot,
    encoding: 'utf8',
  }).trim() === 'true';

const hasCompiler = () => spawnSync('cc', ['--version']).status === 0;

function addCompiler() {
  if (!process.env.CI || process.getuid?.() !== 0) return;
  // The Ubuntu mirror is sometimes slow or drops a connection.
  const apt = ['-o', 'Acquire::Retries=5', '-o', 'DPkg::Lock::Timeout=120'];
  execFileSync('apt-get', [...apt, 'update'], { stdio: 'inherit' });
  execFileSync(
    'apt-get',
    [...apt, 'install', '-y', '--no-install-recommends', 'gcc', 'libc6-dev', 'xz-utils'],
    { stdio: 'inherit' },
  );
}

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/** By process, not by age: with a slow mirror the holder needed six minutes and was taken for dead. */
function isLockAbandoned() {
  const held = statSync(lock, { throwIfNoEntry: false });
  if (!held) return false;
  const age = Date.now() - held.mtimeMs;
  if (age > MAX_LOCK_MS) return true;
  try {
    const pid = Number(readFileSync(lockOwner, 'utf8'));
    if (pid > 0) return !isRunning(pid);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return age > OWNERLESS_LOCK_MS;
}

/** True when this process now holds the lock; a lock left behind by a killed run is removed. */
function tryLock() {
  try {
    mkdirSync(lock);
    writeFileSync(lockOwner, String(process.pid));
    return true;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  if (isLockAbandoned()) rmSync(lock, { recursive: true, force: true });
  return false;
}

/** CI runs several Jest processes side by side; apt allows only one of them at a time. */
export default async function setupTypst() {
  if (process.platform !== 'linux') return;
  if (!tryLock()) {
    console.log('Typst setup: waiting for another process');
    while (!tryLock()) await sleep(1000);
  }
  try {
    if (needsCompiler() && !hasCompiler()) addCompiler();
    execFileSync(...installScript(), {
      cwd: appRoot,
      stdio: 'inherit',
    });
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}
