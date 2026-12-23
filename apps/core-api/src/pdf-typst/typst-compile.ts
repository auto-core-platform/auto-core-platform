import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type { TypstToolchain } from './typst-assets.js';

export const TYPST_TIMEOUT_MS = 15_000;
const MAX_DIAGNOSTIC_CHARS = 4000;

export type TypstJob = {
  /** Everything the template can read; passed as `--root`. */
  root: string;
  /** Empty directory: no package can be resolved. */
  packages: string;
  output: string;
  creationTimestamp: number;
  format?: 'pdf' | 'png';
};

export type TypstCompileResult = {
  exitCode: number | null;
  timedOut: boolean;
  diagnostics: string;
};

function typstArguments(toolchain: TypstToolchain, job: TypstJob): string[] {
  return [
    toolchain.binary,
    'compile',
    '--root',
    job.root,
    '--font-path',
    toolchain.fontDirectory,
    '--ignore-system-fonts',
    '--ignore-embedded-fonts',
    '--package-path',
    job.packages,
    '--package-cache-path',
    job.packages,
    ...(job.format === 'png'
      ? ['--format', 'png', '--ppi', '110']
      : ['--pdf-standard', 'a-3b']),
    '--creation-timestamp',
    String(job.creationTimestamp),
    '--jobs',
    '1',
    '--diagnostic-format',
    'short',
    join(job.root, 'main.typ'),
    job.output,
  ];
}

function killProcessGroup(pid: number): void {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // The group is already gone.
  }
}

/**
 * Runs the compiler behind the sandbox launcher with an empty environment in its own
 * process group. The launcher forbids leaving the group, so killing it takes the whole tree.
 */
export function compileWithTypst(
  toolchain: TypstToolchain,
  job: TypstJob,
  timeoutMs = TYPST_TIMEOUT_MS,
): Promise<TypstCompileResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(toolchain.sandbox, typstArguments(toolchain, job), {
      cwd: job.root,
      detached: true,
      env: {},
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let diagnostics = '';
    let timedOut = false;
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      diagnostics = (diagnostics + chunk).slice(0, MAX_DIAGNOSTIC_CHARS);
    });
    const deadline = setTimeout(() => {
      timedOut = true;
      if (child.pid) killProcessGroup(child.pid);
    }, timeoutMs);
    child.once('error', (error) => {
      clearTimeout(deadline);
      reject(error);
    });
    child.once('exit', () => {
      if (child.pid) killProcessGroup(child.pid);
    });
    child.once('close', (exitCode) => {
      clearTimeout(deadline);
      resolve({ exitCode, timedOut, diagnostics });
    });
  });
}
