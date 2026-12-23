/**
 * Installs the pinned Typst toolchain once before a Jest run, so that specs can render
 * documents. The sandbox launcher needs a C compiler; the Playwright container of the
 * CI e2e job ships none, so it is added there (CI containers running as root only).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const appRoot = fileURLToPath(new URL('..', import.meta.url));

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

export default function setupTypst() {
  if (process.platform !== 'linux') return;
  if (!hasCompiler()) addCompiler();
  execFileSync(process.execPath, ['scripts/install-typst.mjs'], {
    cwd: appRoot,
    stdio: 'inherit',
  });
}
