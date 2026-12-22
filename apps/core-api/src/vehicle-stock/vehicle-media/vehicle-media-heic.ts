import { BadRequestException } from '@nestjs/common';
import { fork } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { HeicWorkerResponse } from './vehicle-media-heic.worker.js';

const CONVERSION_TIMEOUT_MS = 30_000;

export function vehiclePhotoUnreadable(): BadRequestException {
  return new BadRequestException({
    code: 'VEHICLE_PHOTO_UNREADABLE',
    message: 'Vehicle photo could not be read.',
  });
}

export function vehiclePhotoTooManyPixels(): BadRequestException {
  return new BadRequestException({
    code: 'VEHICLE_PHOTO_TOO_MANY_PIXELS',
    message: 'Vehicle photo exceeds the maximum pixel count.',
  });
}

/** Decodes HEIC in a child process: the decoder is synchronous and would block every other request. */
export function convertHeicToJpeg(
  bytes: Buffer,
  maxPixels: number,
): Promise<Buffer> {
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
      worker.kill('SIGKILL');
      action();
    };
    const fail = (error: Error): void => finish(() => reject(error));
    const timeout = setTimeout(
      () => fail(vehiclePhotoUnreadable()),
      CONVERSION_TIMEOUT_MS,
    );

    worker.once('message', (response: HeicWorkerResponse) => {
      if (response.type === 'result') {
        finish(() => resolve(Buffer.from(response.bytes)));
        return;
      }
      fail(
        response.reason === 'too_many_pixels'
          ? vehiclePhotoTooManyPixels()
          : vehiclePhotoUnreadable(),
      );
    });
    worker.once('error', () => fail(vehiclePhotoUnreadable()));
    worker.once('exit', () => fail(vehiclePhotoUnreadable()));
    worker.send({ bytes, maxPixels });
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
