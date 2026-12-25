import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const TIMEOUT_MS = 30_000;
/** The script reports a failed check with this status and `{"rule": ...}`. */
const CHECK_FAILED_STATUS = 2;

const SCRIPT = fileURLToPath(
  new URL('../../pdf-packager/package_hybrid.py', import.meta.url),
);

/** The hybrid contradicts the canonical XML or the Factur-X rules; it must never be released. */
export class EInvoiceHybridCheckError extends Error {
  constructor(readonly rule: string) {
    super(rule);
    this.name = 'EInvoiceHybridCheckError';
  }
}

/** `PDF_PACKAGER_PYTHON` names the interpreter that has the pinned pikepdf (pdf-packager/). */
async function runPackager(args: string[]): Promise<string> {
  try {
    const { stdout } = await run(
      process.env.PDF_PACKAGER_PYTHON?.trim() || 'python3',
      ['-I', SCRIPT, ...args],
      { env: {}, timeout: TIMEOUT_MS, killSignal: 'SIGKILL' },
    );
    return (JSON.parse(stdout) as { xmlSha256: string }).xmlSha256;
  } catch (error) {
    const failed = error as { code?: unknown; stdout?: string };
    if (failed.code !== CHECK_FAILED_STATUS || !failed.stdout) throw error;
    throw new EInvoiceHybridCheckError(
      (JSON.parse(failed.stdout) as { rule: string }).rule,
    );
  }
}

async function inScratchDirectory<T>(
  work: (directory: string) => Promise<T>,
): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), 'acp-hybrid-'));
  try {
    return await work(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const assertSameXml = (extracted: string, xml: Buffer) => {
  if (extracted !== createHash('sha256').update(xml).digest('hex')) {
    throw new EInvoiceHybridCheckError('XML_DIGEST');
  }
};

/** The production checks of a hybrid, with the XML read back out of the PDF. */
export function verifyEInvoiceHybrid(
  hybrid: Buffer,
  xml: Buffer,
): Promise<void> {
  return inScratchDirectory(async (directory) => {
    const path = join(directory, 'hybrid.pdf');
    await writeFile(path, hybrid, { mode: 0o600 });
    assertSameXml(await runPackager(['verify', path]), xml);
  });
}

/** Factur-X hybrid of a native Typst PDF/A-3b and the exact validated XML bytes (ADR-0054 §6). */
export function packageEInvoiceHybrid(
  pdf: Buffer,
  xml: Buffer,
): Promise<Buffer> {
  return inScratchDirectory(async (directory) => {
    const source = join(directory, 'source.pdf');
    const data = join(directory, 'factur-x.xml');
    const output = join(directory, 'hybrid.pdf');
    await writeFile(source, pdf, { mode: 0o600 });
    await writeFile(data, xml, { mode: 0o600 });
    assertSameXml(await runPackager(['pack', source, data, output]), xml);
    return readFile(output);
  });
}
