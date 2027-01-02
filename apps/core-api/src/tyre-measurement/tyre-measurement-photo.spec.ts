import { describe, expect, it } from 'vitest';
import {
  fillImageDecodeSlot,
  largePhoto,
} from '../common/media/image-decode-slot.spec.support.js';
import { normalizeTyrePhoto } from './tyre-measurement-photo.js';

describe('normalizeTyrePhoto', () => {
  it('keeps the 503 when other photos are being processed', async () => {
    const photo = await largePhoto();
    const release = fillImageDecodeSlot();
    try {
      await expect(normalizeTyrePhoto(photo)).rejects.toMatchObject({
        status: 503,
        response: { code: 'VEHICLE_PHOTO_BUSY' },
      });
    } finally {
      await release();
    }
  });

  it('refuses a file that is no picture', async () => {
    await expect(
      normalizeTyrePhoto(Buffer.from('no picture')),
    ).rejects.toMatchObject({
      response: { code: 'TYRE_MEASUREMENT_MEDIA_INVALID' },
    });
  });
});
