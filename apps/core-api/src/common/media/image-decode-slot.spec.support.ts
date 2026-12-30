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
