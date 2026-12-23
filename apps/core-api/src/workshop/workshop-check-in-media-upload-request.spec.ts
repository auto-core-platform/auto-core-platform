import sharp from 'sharp';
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

  it('still rejects an image beyond the pixel limit with its code', async () => {
    await expect(
      processCheckInMediaBytes(await upload(9000, 6000)),
    ).rejects.toMatchObject({
      response: { code: 'CHECK_IN_MEDIA_INVALID' },
    });
  });
});
