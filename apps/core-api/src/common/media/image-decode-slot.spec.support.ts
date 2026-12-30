import sharp from 'sharp';
import {
  IMAGE_DECODE_MAX_WAITING,
  imageDecodeSlot,
} from './image-decode-slot.js';

/** A photo large enough to need the slot. */
export function largePhoto(): Promise<Buffer> {
  return sharp({
    create: { width: 4000, height: 3000, channels: 3, background: '#336699' },
  })
    .jpeg()
    .toBuffer();
}

/** Takes the slot and fills the line of large photos, so the next one is refused. Returns the release. */
export function fillImageDecodeSlot(): () => Promise<void> {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  const tasks = Array.from({ length: IMAGE_DECODE_MAX_WAITING.photo + 1 }, () =>
    imageDecodeSlot.run('photo', () => opened),
  );
  return async () => {
    open();
    await Promise.all(tasks);
  };
}

/**
 * Runs an upload with two large photos: each waits 20 s for a foreign task, together more than
 * the 25 s limit. Needs fake timers without `setImmediate`; `advance` moves them.
 */
export async function runWhilePhotosWaitTwice<T>(
  upload: () => Promise<T>,
  advance: (ms: number) => void,
): Promise<T> {
  const holdSlot = () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    return { done: imageDecodeSlot.run('heic', () => held), release };
  };
  const untilWaiting = async (count: number) => {
    while (imageDecodeSlot.waitingCount() !== count) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };

  const first = holdSlot();
  const result = upload();
  // The caller awaits `result` only at the end; an early rejection must not count as unhandled.
  result.catch(() => undefined);
  await untilWaiting(1);
  const second = holdSlot();
  advance(20_000);
  first.release();
  // The first photo leaves the line, the second foreign task starts, then the second photo waits.
  await untilWaiting(0);
  await untilWaiting(1);
  advance(20_000);
  second.release();
  await Promise.all([first.done, second.done]);
  return result;
}
