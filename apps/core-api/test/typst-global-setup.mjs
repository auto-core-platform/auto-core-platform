/**
 * Installs the pinned Typst toolchain once before a Jest run, so that specs can render
 * documents. The sandbox launcher needs a C compiler; the Playwright container of the
 * CI e2e job ships none, so it is added there (CI containers running as root only).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const lock = join(tmpdir(), 'acp-typst-setup.lock');
const STALE_LOCK_MS = 5 * 60_000;

const hasCompiler = () => spawnSync('cc', ['--version']).status === 0;

function addCompiler() {
  if (!process.env.CI || process.getuid?.() !== 0) return;
  execFileSync('apt-get', ['update'], { stdio: 'inherit' });
  execFileSync(
    'apt-get',
    ['install', '-y', '--no-install-recommends', 'gcc', 'libc6-dev', 'xz-utils'],
    { stdio: 'inherit' },
  );
}

/** True when this process now holds the lock; a lock left behind by a killed run is removed. */
function tryLock() {
  try {
    mkdirSync(lock);
    return true;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const held = statSync(lock, { throwIfNoEntry: false });
  if (held && Date.now() - held.mtimeMs > STALE_LOCK_MS) {
    rmSync(lock, { recursive: true, force: true });
  }
  return false;
}

/** CI runs several Jest processes side by side; apt allows only one of them at a time. */
export default async function setupTypst() {
  if (process.platform !== 'linux') return;
  while (!tryLock()) await sleep(1000);
  try {
    if (!hasCompiler()) addCompiler();
    execFileSync(process.execPath, ['scripts/install-typst.mjs'], {
      cwd: appRoot,
      stdio: 'inherit',
    });
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}
