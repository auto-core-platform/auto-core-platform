import { describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import sharp from 'sharp';
import {
  fillImageDecodeSlot,
  largePhoto,
  runWhilePhotosWaitTwice,
} from '../common/media/image-decode-slot.spec.support.js';
import {
  assemblePurchaseDocument,
  isHeic,
} from './purchase-invoice-document-pages.js';

const heicFixture = new URL(
  '../vehicle-stock/vehicle-media/fixtures/red-64x48.heic',
  import.meta.url,
);

const image = (width: number, height: number, format: 'jpeg' | 'png') =>
  sharp({
    create: { width, height, channels: 3, background: '#336699' },
  })
    [format]()
    .toBuffer();

const upload = (buffer: Buffer, originalname = 'IMG_1.jpg') => ({
  buffer,
  originalname,
});

async function pageSizes(pdf: Buffer) {
  const task = getDocument({ data: new Uint8Array(pdf) });
  const doc = await task.promise;
  const sizes: Array<[number, number]> = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const page = await doc.getPage(n);
    const operators = await page.getOperatorList();
    expect(operators.fnArray).toContain(OPS.paintImageXObject);
    sizes.push([page.view[2], page.view[3]]);
  }
  await task.destroy();
  return sizes;
}

describe('assemblePurchaseDocument (AUT-3268)', () => {
  it('joins 2 JPG and 1 HEIC into one PDF with 3 pages in the given order', async () => {
    const heic = await readFile(heicFixture);
    expect(isHeic(heic)).toBe(true);

    const result = await assemblePurchaseDocument([
      upload(await image(200, 300, 'jpeg'), 'seite1.jpg'),
      upload(heic, 'seite2.heic'),
      upload(await image(300, 200, 'jpeg'), 'seite3.jpg'),
    ]);

    expect(result.type).toEqual({
      contentType: 'application/pdf',
      extension: 'pdf',
    });
    expect(result.originalname).toBe('seite1.jpg');
    // 595 pt wide, height follows each picture: portrait, 4:3 (HEIC), landscape.
    await expect(pageSizes(result.body)).resolves.toEqual([
      [595, 893],
      [595, 446],
      [595, 397],
    ]);
  });

  it('gives the same bytes for the same photos', async () => {
    const files = [
      upload(await image(40, 60, 'jpeg')),
      upload(await image(60, 40, 'png')),
    ];
    const first = await assemblePurchaseDocument(files);
    const second = await assemblePurchaseDocument(files);
    expect(first.body.equals(second.body)).toBe(true);
  });

  it('converts a single HEIC photo to a JPEG', async () => {
    const result = await assemblePurchaseDocument([
      upload(await readFile(heicFixture), 'IMG_2.heic'),
    ]);
    expect(result.type.contentType).toBe('image/jpeg');
    await expect(sharp(result.body).metadata()).resolves.toMatchObject({
      format: 'jpeg',
      width: 64,
      height: 48,
    });
  });

  it('shrinks large photos of a multi-page document', async () => {
    const result = await assemblePurchaseDocument([
      upload(await image(4000, 3000, 'jpeg')),
      upload(await image(100, 100, 'jpeg')),
    ]);
    const text = result.body.toString('latin1');
    expect(text).toContain('/Width 2500 /Height 1875');
  });

  it('keeps the 503 when other photos are being processed', async () => {
    const photo = await largePhoto();
    const release = fillImageDecodeSlot();
    try {
      await expect(
        assemblePurchaseDocument([upload(photo), upload(photo)]),
      ).rejects.toMatchObject({
        status: 503,
        response: { code: 'VEHICLE_PHOTO_BUSY' },
      });
    } finally {
      await release();
    }
  });

  it('gives all pages together one wait limit', async () => {
    const photo = await largePhoto();
    vi.useFakeTimers({ toNotFake: ['setImmediate', 'nextTick'] });
    try {
      await expect(
        runWhilePhotosWaitTwice(
          () => assemblePurchaseDocument([upload(photo), upload(photo)]),
          (ms) => vi.advanceTimersByTime(ms),
        ),
      ).rejects.toMatchObject({
        status: 503,
        response: { code: 'VEHICLE_PHOTO_BUSY' },
      });
    } finally {
      vi.useRealTimers();
    }
  }, 30_000);

  it('keeps a single JPG byte for byte', async () => {
    const jpeg = await image(20, 20, 'jpeg');
    const result = await assemblePurchaseDocument([upload(jpeg)]);
    expect(result.body).toBe(jpeg);
    expect(result.converted).toBe(false);
  });

  it.each([
    [
      'a PDF next to a photo',
      async () => [
        upload(Buffer.from('%PDF-1.4 x')),
        upload(await image(10, 10, 'jpeg')),
      ],
      'PURCHASE_DOCUMENT_PDF_NOT_COMBINABLE',
    ],
    [
      'more than 10 photos',
      async () => {
        const jpeg = await image(10, 10, 'jpeg');
        return Array.from({ length: 11 }, () => upload(jpeg));
      },
      'PURCHASE_DOCUMENT_TOO_MANY_PAGES',
    ],
    ['no file', () => Promise.resolve([]), 'PURCHASE_DOCUMENT_REQUIRED'],
    [
      'a damaged HEIC',
      async () => [upload((await readFile(heicFixture)).subarray(0, 40))],
      'PURCHASE_DOCUMENT_UNREADABLE',
    ],
    [
      'a damaged photo among several',
      async () => [
        upload(Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01])),
        upload(await image(10, 10, 'jpeg')),
      ],
      'PURCHASE_DOCUMENT_UNREADABLE',
    ],
  ])('refuses %s', async (_name, files, code) => {
    await expect(assemblePurchaseDocument(await files())).rejects.toMatchObject(
      {
        response: { code },
      },
    );
  });
});
