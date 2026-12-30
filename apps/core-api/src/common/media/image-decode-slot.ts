import { AsyncLocalStorage } from 'node:async_hooks';
import { ServiceUnavailableException } from '@nestjs/common';
import sharp from 'sharp';

/** Runs one task at a time in arrival order; per kind a limited number of tasks wait, each for a limited time. */
export function createSingleSlot<Kind extends string>({
  maxWaiting,
  maxWaitMs,
  busyError,
}: {
  maxWaiting: Record<Kind, number>;
  maxWaitMs: number;
  busyError: () => Error;
}) {
  type Waiter = { kind: Kind; grant: () => void };
  let running = false;
  const waiting: Waiter[] = [];
  const sharedWait = new AsyncLocalStorage<{ leftMs: number }>();

  const acquire = (kind: Kind): Promise<void> => {
    if (!running) {
      running = true;
      return Promise.resolve();
    }
    const sameKind = waiting.filter((waiter) => waiter.kind === kind).length;
    if (sameKind >= maxWaiting[kind]) return Promise.reject(busyError());
    const budget = sharedWait.getStore() ?? { leftMs: maxWaitMs };
    if (budget.leftMs <= 0) return Promise.reject(busyError());
    const waitingSince = performance.now();
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        kind,
        grant: () => {
          clearTimeout(timeout);
          budget.leftMs -= performance.now() - waitingSince;
          resolve();
        },
      };
      const timeout = setTimeout(() => {
        waiting.splice(waiting.indexOf(waiter), 1);
        budget.leftMs = 0;
        reject(busyError());
      }, budget.leftMs);
      waiting.push(waiter);
    });
  };

  const release = (): void => {
    const next = waiting.shift();
    if (next) next.grant();
    else running = false;
  };

  return {
    waitingCount: (): number => waiting.length,
    /** All waits inside `work` together get one wait limit, for a request with several pictures. */
    shareWait: <T>(work: () => Promise<T>): Promise<T> =>
      sharedWait.run({ leftMs: maxWaitMs }, work),
    async run<T>(kind: Kind, task: () => Promise<T>): Promise<T> {
      await acquire(kind);
      try {
        return await task();
      } finally {
        release();
      }
    },
  };
}

/** Waiting requests keep their upload in memory, so the line is short. */
export const IMAGE_DECODE_MAX_WAITING = { heic: 4, photo: 8 };
/**
 * Firebase Hosting ends a request after 60 s: this wait plus a HEIC conversion of up to 30 s stays below it.
 * A request with several pictures needs `shareWait`, otherwise each picture may wait this long.
 */
const MAX_WAIT_MS = 25_000;
/** Smaller photos, such as those the browser has already reduced, never wait behind a HEIC conversion. */
export const LARGE_IMAGE_PIXELS = 8_000_000;

/**
 * One memory-heavy picture per instance: a HEIC conversion or a large decode in this process.
 * Take it only around the decode itself. Nested use would wait for itself.
 * Typst has its own slot (pdf-typst/typst-slot.ts): a short PDF must not wait for a HEIC conversion.
 */
export const imageDecodeSlot = createSingleSlot({
  maxWaiting: IMAGE_DECODE_MAX_WAITING,
  maxWaitMs: MAX_WAIT_MS,
  busyError: () =>
    new ServiceUnavailableException({
      code: 'VEHICLE_PHOTO_BUSY',
      message: 'Too many photos are being processed. Please retry.',
    }),
});

/** Runs a sharp decode of `input`; large pictures wait for the shared slot and may answer 503. */
export async function withImageDecodeSlot<T>(
  input: Buffer,
  decode: () => Promise<T>,
): Promise<T> {
  // An unreadable header is left to `decode`, which reports it with the caller's own error.
  const header = await sharp(input, { limitInputPixels: false })
    .metadata()
    .catch(() => undefined);
  const pixels = (header?.width ?? 0) * (header?.height ?? 0);
  return pixels > LARGE_IMAGE_PIXELS
    ? imageDecodeSlot.run('photo', decode)
    : decode();
}
