/**
 * Installs the pinned Typst binary and, on Linux, builds the sandbox launcher.
 * The archive digest is checked before extraction and the binary digest after it;
 * anything that does not match the pin is rejected.
 *
 *   node scripts/install-typst.mjs [--home <dir>] [--platform <os-arch>] [--archive <file>]
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pin = JSON.parse(
  readFileSync(resolve(appRoot, 'src/pdf-typst/assets/typst-pin.json'), 'utf8'),
);

const { values } = parseArgs({
  options: {
    home: { type: 'string' },
    platform: { type: 'string' },
    archive: { type: 'string' },
  },
});
const host = `${process.platform}-${process.arch}`;
const platform = values.platform ?? host;
const target = pin.platforms[platform];
if (!target) throw new Error(`No pinned Typst build for ${platform}`);
const home = resolve(
  values.home ?? join(appRoot, '.typst', `${pin.version}-${platform}`),
);
const executable = platform.startsWith('win32') ? 'typst.exe' : 'typst';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function loadArchive() {
  if (values.archive) return readFileSync(values.archive);
  const response = await fetch(`${pin.source}${target.archive}`, {
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    throw new Error(`Typst download failed with status ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

function requireDigest(bytes, expected, label) {
  if (sha256(bytes) !== expected) {
    throw new Error(`Rejected ${label}: SHA-256 does not match the pin`);
  }
}

const isInstalled = (path) =>
  existsSync(path) && sha256(readFileSync(path)) === target.binarySha256;

function copyNotices(folder) {
  for (const notice of ['LICENSE', 'NOTICE']) {
    const source = join(folder, notice);
    if (existsSync(source)) copyFileSync(source, join(home, notice));
  }
}

async function installBinary() {
  const destination = join(home, executable);
  if (!values.archive && isInstalled(destination)) return;
  const bytes = await loadArchive();
  requireDigest(bytes, target.archiveSha256, target.archive);
  const staging = mkdtempSync(join(home, '.staging-'));
  try {
    const archive = join(staging, target.archive);
    writeFileSync(archive, bytes);
    execFileSync('tar', ['-xf', archive, '-C', staging]);
    const folder = join(
      staging,
      target.archive.replace(/\.(tar\.xz|zip)$/, ''),
    );
    const binary = join(folder, executable);
    requireDigest(readFileSync(binary), target.binarySha256, executable);
    copyNotices(folder);
    chmodSync(binary, 0o755);
    renameSync(binary, destination);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function buildSandbox() {
  if (platform !== host || process.platform !== 'linux') return;
  const staging = join(home, `typst-sandbox.${process.pid}`);
  execFileSync('cc', [
    '-O2',
    '-Wall',
    '-Werror',
    '-o',
    staging,
    resolve(appRoot, 'native/typst-sandbox.c'),
  ]);
  renameSync(staging, join(home, 'typst-sandbox'));
}

mkdirSync(home, { recursive: true });
await installBinary();
buildSandbox();
console.log(`Typst ${pin.version} (${platform}) installed in ${home}`);
