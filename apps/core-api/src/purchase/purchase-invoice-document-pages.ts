import {
  BadRequestException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import sharp from 'sharp';
import {
  imageDecodeSlot,
  withImageDecodeSlot,
} from '../common/media/image-decode-slot.js';
import { convertHeicToJpeg } from '../vehicle-stock/vehicle-media/vehicle-media-heic.js';
import {
  assertPurchaseDocument,
  detectPurchaseDocumentType,
  type PurchaseDocumentType,
} from './purchase-invoice-document.helpers.js';
import {
  buildImagePdf,
  type PdfPageImage,
} from './purchase-invoice-document-pdf.js';

export const PURCHASE_DOCUMENT_MAX_PAGES = 10;
/** Long edge of a converted page: sharp enough to read an A4 invoice. */
const PAGE_MAX_EDGE = 2500;
const PAGE_MAX_INPUT_PIXELS = 50_000_000;
const HEIC_BRANDS = [
  'heic',
  'heix',
  'heim',
  'heis',
  'hevc',
  'hevx',
  'mif1',
  'msf1',
];

export type PurchaseDocumentUpload = {
  originalname?: string;
  buffer?: Buffer;
};

export type AssembledPurchaseDocument = {
  body: Buffer;
  type: PurchaseDocumentType;
  /** multer's latin1 name of the first file; its extension may differ from `type`. */
  originalname: string | undefined;
  converted: boolean;
};

export function isHeic(body: Buffer): boolean {
  return (
    body.subarray(4, 8).toString('latin1') === 'ftyp' &&
    HEIC_BRANDS.includes(body.subarray(8, 12).toString('latin1'))
  );
}

function unreadable(): BadRequestException {
  return new BadRequestException({
    code: 'PURCHASE_DOCUMENT_UNREADABLE',
    message: 'A photo cannot be read or is too large',
  });
}

function unsupported(): UnsupportedMediaTypeException {
  return new UnsupportedMediaTypeException({
    code: 'PURCHASE_DOCUMENT_BILL_TYPE_UNSUPPORTED',
    message: 'Only PDF, JPG, PNG and HEIC files are allowed',
  });
}

async function toPage(body: Buffer): Promise<PdfPageImage> {
  let source = body;
  if (isHeic(body)) {
    source = await convertHeicToJpeg(body).catch((error: unknown) => {
      // The converter is shared with vehicle photos and names them in its 400s.
      if (error instanceof BadRequestException) throw unreadable();
      throw error;
    });
  }
  return withImageDecodeSlot(source, () => decodePage(source));
}

/** One after the other: decoding is memory-heavy. */
async function toPages(bodies: Buffer[]): Promise<PdfPageImage[]> {
  const pages: PdfPageImage[] = [];
  for (const body of bodies) pages.push(await toPage(body));
  return pages;
}

async function decodePage(source: Buffer): Promise<PdfPageImage> {
  try {
    const { data, info } = await sharp(source, {
      limitInputPixels: PAGE_MAX_INPUT_PIXELS,
    })
      .rotate()
      .resize({
        width: PAGE_MAX_EDGE,
        height: PAGE_MAX_EDGE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .jpeg({ quality: 80 })
      .toBuffer({ resolveWithObject: true });
    return { jpeg: data, width: info.width, height: info.height };
  } catch {
    throw unreadable();
  }
}

/**
 * Turns the upload into the one file that is stored: a single PDF, JPG or PNG stays byte for
 * byte, a single HEIC photo becomes a JPEG and several photos become one PDF in the given order.
 */
export async function assemblePurchaseDocument(
  files: PurchaseDocumentUpload[],
): Promise<AssembledPurchaseDocument> {
  if (files.length > PURCHASE_DOCUMENT_MAX_PAGES) {
    throw new BadRequestException({
      code: 'PURCHASE_DOCUMENT_TOO_MANY_PAGES',
      message: 'At most 10 photos per document',
    });
  }
  const bodies = (files.length ? files : [{ buffer: undefined }]).map(
    ({ buffer }) => {
      assertPurchaseDocument(buffer);
      return buffer;
    },
  );
  const originalname = files[0]?.originalname;
  const types = bodies.map((body) => detectPurchaseDocumentType(body));
  if (types.some((type, i) => !type && !isHeic(bodies[i]))) {
    throw unsupported();
  }

  if (bodies.length === 1 && types[0]) {
    return { body: bodies[0], type: types[0], originalname, converted: false };
  }
  if (types.some((type) => type?.extension === 'pdf')) {
    throw new BadRequestException({
      code: 'PURCHASE_DOCUMENT_PDF_NOT_COMBINABLE',
      message: 'A PDF cannot be combined with other files',
    });
  }

  const pages = await imageDecodeSlot.shareWait(() => toPages(bodies));
  const single = pages.length === 1;
  const body = single ? pages[0].jpeg : buildImagePdf(pages);
  assertPurchaseDocument(body);
  return {
    body,
    type: single
      ? { contentType: 'image/jpeg', extension: 'jpg' }
      : { contentType: 'application/pdf', extension: 'pdf' },
    originalname,
    converted: true,
  };
}
