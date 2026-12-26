/**
 * The real tools for the Factur-X hybrid specs (AUT-4298): the pinned pikepdf of the PDF worker in
 * a throw-away virtual environment, and veraPDF. Needs python3 with `venv`, Java and curl. Both are
 * provisioned once and verified (pip --require-hashes, SHA-256); a missing tool fails the spec,
 * never skips it. veraPDF is a CI and release check only and is not part of any image.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERAPDF_URL =
  'https://repo1.maven.org/maven2/org/verapdf/apps/cli/1.30.4/cli-1.30.4.jar';
const VERAPDF_SHA256 =
  'f00c4d2a18dd3af7e9450bc9ac6688726fc4acf1a9d97d52e3e992021e84f93e';

const requirements = fileURLToPath(
  new URL('../../pdf-packager/requirements.txt', import.meta.url),
);

const sha256 = (path: string) =>
  createHash('sha256').update(readFileSync(path)).digest('hex');

/** Points the worker code at an interpreter with the pinned packaging dependencies. */
export function installPdfPackager(): void {
  const home = join(
    tmpdir(),
    `acp-pdf-packager-${sha256(requirements).slice(0, 12)}`,
  );
  const python = join(home, 'bin', 'python');
  if (!existsSync(join(home, 'ready'))) {
    // Built aside and renamed, so that parallel Jest workers never see half an environment.
    const partial = mkdtempSync(`${home}-`);
    execFileSync('python3', ['-m', 'venv', partial], { stdio: 'pipe' });
    execFileSync(
      join(partial, 'bin', 'python'),
      [
        '-m',
        'pip',
        'install',
        '--quiet',
        '--require-hashes',
        '-r',
        requirements,
      ],
      { stdio: 'pipe' },
    );
    writeFileSync(join(partial, 'ready'), '');
    try {
      renameSync(partial, home);
    } catch {
      rmSync(partial, { recursive: true, force: true });
    }
  }
  process.env.PDF_PACKAGER_PYTHON = python;
}

function veraPdfJar(): string {
  const jar = join(tmpdir(), `verapdf-cli-${VERAPDF_SHA256.slice(0, 12)}.jar`);
  if (!existsSync(jar) || sha256(jar) !== VERAPDF_SHA256) {
    const partial = `${jar}.${process.pid}`;
    execFileSync('curl', [
      '-fsSL',
      '--retry',
      '3',
      '--retry-all-errors',
      '-o',
      partial,
      VERAPDF_URL,
    ]);
    if (sha256(partial) !== VERAPDF_SHA256) {
      throw new Error('veraPDF jar has an unexpected SHA-256.');
    }
    renameSync(partial, jar);
  }
  return jar;
}

/** The IDs of the PDF/A-3b rules a file breaks; empty when veraPDF calls it compliant. */
export function veraPdfFailures(pdf: Buffer): string[] {
  const directory = mkdtempSync(join(tmpdir(), 'acp-verapdf-'));
  try {
    const path = join(directory, 'document.pdf');
    writeFileSync(path, pdf);
    let report: string;
    try {
      report = execFileSync(
        'java',
        ['-jar', veraPdfJar(), '--flavour', '3b', path],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      );
    } catch (error) {
      // veraPDF ends with status 1 for a non-compliant file and still writes the report.
      report = String((error as { stdout?: string }).stdout ?? '');
    }
    if (report.includes('isCompliant="true"')) return [];
    if (!report.includes('isCompliant="false"')) {
      throw new Error(`veraPDF gave no result: ${report.slice(0, 500)}`);
    }
    return [...report.matchAll(/clause="([^"]+)"/g)].map((match) => match[1]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
