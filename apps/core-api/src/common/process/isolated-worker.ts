import { fork } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/** Memory that a worker needs before it holds any of the data it works on. */
const RESERVED_PROCESS_BYTES = 64 * 1024 * 1024;
const RESIDENT_CHECK_MS = 100;
const MEMORY_PAGE_BYTES = 4096;

export type IsolatedWorkerFailure =
  /** The process could not be started. */
  | 'NOT_STARTED'
  | 'TIMEOUT'
  | 'MEMORY'
  /** It ended without a result. */
  | 'CRASHED'
  /** The worker itself refused the input; `code` may name the reason. */
  | 'REPORTED';

export class IsolatedWorkerError extends Error {
  constructor(
    readonly reason: IsolatedWorkerFailure,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'IsolatedWorkerError';
  }
}

export type IsolatedWorkerOptions = {
  /** `new URL('./name.ts', import.meta.url)`; the build output runs the `.js` next to it. */
  worker: URL;
  request: object;
  /** Limit for the heap and the buffers that the worker reports. */
  memoryLimitBytes: number;
  wallTimeMs: number;
  heapMb: number;
  semiSpaceMb: number;
  /**
   * Limit for the whole process, read from the outside. A worker that unpacks one large stream
   * cannot report in the meantime. Only checked where `/proc` exists.
   */
  residentLimitBytes?: number;
};

type WorkerMessage =
  | { type: 'memory'; rss: number; heapUsed: number; external: number }
  | { type: 'phase'; name: string }
  | { type: 'error'; code?: string; message: string }
  | { type: 'result' };

/** Runs untrusted input through a worker file in a child process without secrets in its environment. */
export function runIsolatedWorker<Result extends object>(
  options: IsolatedWorkerOptions,
): Promise<Result> {
  const file = workerFile(options.worker);
  const worker = fork(file, [], {
    execArgv: [
      ...(file.endsWith('.ts') ? ['--import=tsx'] : []),
      `--max-old-space-size=${options.heapMb}`,
      `--max-semi-space-size=${options.semiSpaceMb}`,
    ],
    env: workerEnvironment(),
    serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (action: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearInterval(residentCheck);
      worker.kill('SIGKILL');
      action();
    };
    const fail = (
      reason: IsolatedWorkerFailure,
      message: string,
      code?: string,
    ): void =>
      finish(() => reject(new IsolatedWorkerError(reason, message, code)));

    const timeout = setTimeout(
      () => fail('TIMEOUT', 'The worker exceeded its time limit.'),
      options.wallTimeMs,
    );
    const residentCheck = watchResidentMemory(
      worker.pid,
      options.residentLimitBytes,
      () => fail('MEMORY', 'The worker exceeded its memory limit.'),
    );

    worker.on('message', (message: WorkerMessage) => {
      if (message.type === 'error') {
        fail('REPORTED', message.message, message.code);
      } else if (message.type === 'result') {
        // The worker file of the caller decides the fields of its result.
        finish(() => resolve(message as unknown as Result));
      } else if (
        message.type === 'memory' &&
        message.heapUsed + message.external + RESERVED_PROCESS_BYTES >
          options.memoryLimitBytes
      ) {
        fail('MEMORY', 'The worker exceeded its memory limit.');
      }
    });
    worker.once('error', () =>
      fail('NOT_STARTED', 'The worker could not be started.'),
    );
    worker.once('exit', () =>
      fail('CRASHED', 'The worker ended without a result.'),
    );

    worker.send(options.request);
  });
}

function watchResidentMemory(
  pid: number | undefined,
  limitBytes: number | undefined,
  onExceeded: () => void,
): NodeJS.Timeout | undefined {
  if (!pid || !limitBytes) return undefined;
  return setInterval(() => {
    void residentBytes(pid).then((bytes) => {
      if (bytes > limitBytes) onExceeded();
    });
  }, RESIDENT_CHECK_MS);
}

async function residentBytes(pid: number): Promise<number> {
  try {
    const statm = await readFile(`/proc/${pid}/statm`, 'utf8');
    return Number(statm.split(' ')[1]) * MEMORY_PAGE_BYTES;
  } catch {
    return 0;
  }
}

function workerFile(source: URL): string {
  const file = fileURLToPath(source);
  return existsSync(file) ? file : file.replace(/\.ts$/, '.js');
}

function workerEnvironment(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: process.env.NODE_ENV ?? 'production',
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    SYSTEMROOT: process.env.SYSTEMROOT,
    WINDIR: process.env.WINDIR,
  };
}
