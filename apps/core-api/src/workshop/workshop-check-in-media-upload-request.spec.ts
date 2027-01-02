import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { fillImageDecodeSlot } from '../common/media/image-decode-slot.spec.support.js';
import {
  processCheckInMediaBytes,
  validateCheckInMediaUploadRequest,
} from './workshop-check-in-media-upload-request.js';

async function upload(width: number, height: number) {
  const buffer = await sharp({
    create: { width, height, channels: 3, background: '#336699' },
  })
    .jpeg()
    .toBuffer();
  return validateCheckInMediaUploadRequest({
    file: {
      buffer,
      size: buffer.length,
      mimetype: 'image/jpeg',
    } as Express.Multer.File,
    clientUploadId: '11111111-1111-4111-8111-111111111111',
    purpose: 'CHECK_IN',
    expectedRevision: 1,
  });
}

describe('check-in photo processing', () => {
  it('accepts a 48 megapixel phone photo and stores it at 2048 px', async () => {
    const result = await processCheckInMediaBytes(await upload(8064, 6048));
    const stored = await sharp(result.bytes).metadata();
    expect([stored.width, stored.height]).toEqual([2048, 1536]);
  });

  it('keeps the 503 when other photos are being processed', async () => {
    const photo = await upload(4000, 3000);
    const release = fillImageDecodeSlot();
    try {
      await expect(processCheckInMediaBytes(photo)).rejects.toMatchObject({
        status: 503,
        response: { code: 'VEHICLE_PHOTO_BUSY' },
      });
    } finally {
      await release();
    }
  });

  it('still rejects an image beyond the pixel limit with its code', async () => {
    await expect(
      processCheckInMediaBytes(await upload(9000, 6000)),
    ).rejects.toMatchObject({
      response: { code: 'CHECK_IN_MEDIA_INVALID' },
    });
  });
});
