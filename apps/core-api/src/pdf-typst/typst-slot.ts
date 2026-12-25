import { ServiceUnavailableException } from '@nestjs/common';

export const TYPST_SLOT_WAIT_MS = 10_000;
export const PDF_RENDER_BUSY_CODE = 'PDF_RENDER_BUSY';

/** Settles when the last queued compile of this instance has finished. */
let tail: Promise<void> = Promise.resolve();

function busy() {
  return new ServiceUnavailableException({
    code: PDF_RENDER_BUSY_CODE,
    message: 'PDF-Erzeugung ist ausgelastet. Bitte erneut versuchen.',
  });
}

/**
 * At most one Typst compile per instance (ADR-0055), in arrival order. A caller that does not get
 * the slot within `waitMs` leaves the queue with 503 and never starts a compiler.
 */
export async function withTypstSlot<T>(
  run: () => Promise<T>,
  waitMs = TYPST_SLOT_WAIT_MS,
): Promise<T> {
  const ahead = tail;
  let release = () => {};
  const own = new Promise<void>((resolve) => (release = resolve));
  // Those behind wait for everything ahead of this caller too, even if it gives up.
  tail = ahead.then(() => own);
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      ahead,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(busy()), waitMs);
      }),
    ]);
    return await run();
  } finally {
    clearTimeout(timer);
    release();
  }
}
