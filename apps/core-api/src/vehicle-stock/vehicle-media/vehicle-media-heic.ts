import {
  BadRequestException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { fork } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createSingleSlotGate } from './vehicle-media-heic-gate.js';
import type { HeicWorkerResponse } from './vehicle-media-heic.worker.js';

const CONVERSION_TIMEOUT_MS = 30_000;
/*
 * The API container has 1 GiB. Measured worker peaks: 12 MP 333 MB,
 * 24 MP 567 MB, 48 MP 1068 MB. So HEIC is limited to 25 MP, one at a time.
 */
export const VEHICLE_MEDIA_MAX_HEIC_PIXELS = 25_000_000;
export const HEIC_WORKER_MAX_RSS_BYTES = 650 * 1024 * 1024;
const MEMORY_CHECK_INTERVAL_MS = 50;

const logger = new Logger('VehicleMediaHeic');
const oneConversionAtATime = createSingleSlotGate({
  maxWaiting: 4,
  maxWaitMs: 60_000,
  busyError: () =>
    new ServiceUnavailableException({
      code: 'VEHICLE_PHOTO_BUSY',
      message: 'Too many photos are being processed. Please retry.',
    }),
});

export function vehiclePhotoUnreadable(): BadRequestException {
  return new BadRequestException({
    code: 'VEHICLE_PHOTO_UNREADABLE',
    message: 'Vehicle photo could not be read.',
  });
}

function vehiclePhotoHeicTooLarge(): BadRequestException {
  return new BadRequestException({
    code: 'VEHICLE_PHOTO_HEIC_TOO_LARGE',
    message: 'HEIC photo exceeds the maximum size for conversion.',
  });
}

export function vehiclePhotoTooManyPixels(): BadRequestException {
  return new BadRequestException({
    code: 'VEHICLE_PHOTO_TOO_MANY_PIXELS',
    message: 'Vehicle photo exceeds the maximum pixel count.',
  });
}

/** Decodes HEIC in a child process: the decoder is synchronous and would block every other request. */
export function convertHeicToJpeg(bytes: Buffer): Promise<Buffer> {
  return oneConversionAtATime(() => runWorker(bytes));
}

/** Resident memory of a process; 0 where /proc is missing (not on the Linux API container). */
function residentBytes(pid: number | undefined): number {
  try {
    const status = readFileSync(`/proc/${pid}/status`, 'utf8');
    return Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] ?? 0) * 1024;
  } catch {
    return 0;
  }
}

/** Calls onExceeded once the process is over the limit. Polled here: decoding blocks the worker. */
export function watchProcessMemory(
  pid: number | undefined,
  maxBytes: number,
  onExceeded: () => void,
): () => void {
  const timer = setInterval(() => {
    if (residentBytes(pid) <= maxBytes) return;
    clearInterval(timer);
    onExceeded();
  }, MEMORY_CHECK_INTERVAL_MS);
  return () => clearInterval(timer);
}

function runWorker(bytes: Buffer): Promise<Buffer> {
  const workerFile = resolveWorkerFile();
  const worker = fork(workerFile, [], {
    execArgv: workerFile.endsWith('.ts') ? ['--import=tsx'] : [],
    env: { NODE_ENV: process.env.NODE_ENV },
    serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (action: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      stopMemoryWatch();
      worker.kill('SIGKILL');
      action();
    };
    const fail = (error: Error): void => finish(() => reject(error));
    const timeout = setTimeout(
      () => fail(vehiclePhotoUnreadable()),
      CONVERSION_TIMEOUT_MS,
    );

    const stopMemoryWatch = watchProcessMemory(
      worker.pid,
      HEIC_WORKER_MAX_RSS_BYTES,
      () => {
        logger.warn('HEIC conversion stopped: memory limit exceeded.');
        fail(vehiclePhotoHeicTooLarge());
      },
    );

    worker.once('message', (response: HeicWorkerResponse) => {
      if (response.type === 'result') {
        finish(() => resolve(Buffer.from(response.bytes)));
        return;
      }
      fail(
        response.reason === 'too_many_pixels'
          ? vehiclePhotoHeicTooLarge()
          : vehiclePhotoUnreadable(),
      );
    });
    worker.once('error', () => fail(vehiclePhotoUnreadable()));
    worker.once('exit', () => fail(vehiclePhotoUnreadable()));
    worker.send({ bytes, maxPixels: VEHICLE_MEDIA_MAX_HEIC_PIXELS });
  });
}

function resolveWorkerFile(): string {
  const source = fileURLToPath(
    new URL('./vehicle-media-heic.worker.ts', import.meta.url),
  );
  if (existsSync(source)) return source;
  return fileURLToPath(
    new URL('./vehicle-media-heic.worker.js', import.meta.url),
  );
}
