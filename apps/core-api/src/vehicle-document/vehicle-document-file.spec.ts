import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import {
  fillImageDecodeSlot,
  largePhoto,
} from '../common/media/image-decode-slot.spec.support.js';
import {
  prepareDocumentFile,
  VEHICLE_DOCUMENT_MAX_BYTES,
} from './vehicle-document-file.js';

const heicFixture = new URL(
  '../vehicle-stock/vehicle-media/fixtures/red-64x48.heic',
  import.meta.url,
);
const gpsFixture = new URL(
  '../common/media/fixtures/gps-oriented.jpg',
  import.meta.url,
);

const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: { response: { code: string } }) => error.response.code,
  );

describe('prepareDocumentFile (AUT-4038)', () => {
  it('keeps a PDF byte for byte and reads the file name as UTF-8', async () => {
    const buffer = Buffer.from('%PDF-1.4 report');
    const prepared = await prepareDocumentFile({
      buffer,
      originalname: Buffer.from('Gutachten Müller.pdf').toString('latin1'),
    });
    expect(prepared).toEqual({
      bytes: buffer,
      mimeType: 'application/pdf',
      extension: 'pdf',
      fileName: 'Gutachten Müller.pdf',
    });
  });

  it('turns a HEIC photo into a JPEG', async () => {
    const prepared = await prepareDocumentFile({
      buffer: await readFile(heicFixture),
      originalname: 'IMG_1.HEIC',
    });
    expect(prepared.mimeType).toBe('image/jpeg');
    expect(prepared.fileName).toBe('IMG_1.jpg');
    expect((await sharp(prepared.bytes).metadata()).format).toBe('jpeg');
  }, 30_000);

  it('keeps the 503 when other photos are being processed', async () => {
    const photo = await largePhoto();
    const release = fillImageDecodeSlot();
    try {
      await expect(prepareDocumentFile({ buffer: photo })).rejects.toMatchObject({
        status: 503,
        response: { code: 'VEHICLE_PHOTO_BUSY' },
      });
    } finally {
      await release();
    }
  });

  it('removes the location and other metadata from a photo', async () => {
    const prepared = await prepareDocumentFile({
      buffer: await readFile(gpsFixture),
      originalname: 'foto.jpg',
    });
    expect((await sharp(prepared.bytes).metadata()).exif).toBeUndefined();
  });

  it.each([
    ['a missing file', undefined, 'VEHICLE_DOCUMENT_FILE_REQUIRED'],
    ['a text file', Buffer.from('hello'), 'VEHICLE_DOCUMENT_TYPE_UNSUPPORTED'],
    [
      'a file over 20 MB',
      Buffer.alloc(VEHICLE_DOCUMENT_MAX_BYTES + 1),
      'VEHICLE_DOCUMENT_TOO_LARGE',
    ],
    [
      'a damaged picture',
      Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01]),
      'VEHICLE_PHOTO_UNREADABLE',
    ],
  ])('rejects %s with its code', async (_name, buffer, code) => {
    await expect(codeOf(prepareDocumentFile({ buffer }))).resolves.toBe(code);
  });
});
