import {
  BadRequestException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { processUploadImage } from '../common/media/image-processing.js';
import {
  detectPurchaseDocumentType,
  sanitizePurchaseDocumentFilename,
} from '../purchase/purchase-invoice-document.helpers.js';
import {
  convertHeicToJpeg,
  vehiclePhotoUnreadable,
} from '../vehicle-stock/vehicle-media/vehicle-media-heic.js';
import { DEFAULT_VEHICLE_MEDIA_MAIN_LIMITS } from '../vehicle-stock/vehicle-media/vehicle-media-portal-variants.js';
import {
  detectVehiclePhotoMimeType,
  VEHICLE_MEDIA_MAX_INPUT_PIXELS,
} from '../vehicle-stock/vehicle-media/vehicle-media-upload.rules.js';

export const VEHICLE_DOCUMENT_MAX_BYTES = 20 * 1024 * 1024;

export type VehicleDocumentUpload =
  { originalname?: string; buffer?: Buffer } | undefined;

export type PreparedDocumentFile = {
  bytes: Buffer;
  mimeType: 'application/pdf' | 'image/jpeg';
  extension: 'pdf' | 'jpg';
  fileName: string;
};

/**
 * Checks an upload by its bytes. A PDF is kept as it is; a picture (JPEG, PNG, WebP, HEIC) is stored as an upright
 * JPEG without metadata, so it opens in every browser and carries no location.
 */
export async function prepareDocumentFile(
  file: VehicleDocumentUpload,
): Promise<PreparedDocumentFile> {
  const body = requireBody(file);
  if (detectPurchaseDocumentType(body)?.extension === 'pdf') {
    return {
      bytes: body,
      mimeType: 'application/pdf',
      extension: 'pdf',
      fileName: fileName(file, 'pdf'),
    };
  }
  return {
    bytes: await toJpeg(body),
    mimeType: 'image/jpeg',
    extension: 'jpg',
    fileName: fileName(file, 'jpg').replace(/\.(png|webp|heic|heif)$/i, '.jpg'),
  };
}

export function vehicleDocumentTooLarge(): PayloadTooLargeException {
  return new PayloadTooLargeException({
    code: 'VEHICLE_DOCUMENT_TOO_LARGE',
    message: 'The file exceeds the 20 MB upload limit.',
  });
}

function requireBody(file: VehicleDocumentUpload): Buffer {
  const body = file?.buffer;
  if (!body?.length) {
    throw new BadRequestException({
      code: 'VEHICLE_DOCUMENT_FILE_REQUIRED',
      message: 'Choose a file to upload.',
    });
  }
  if (body.length > VEHICLE_DOCUMENT_MAX_BYTES) {
    throw vehicleDocumentTooLarge();
  }
  return body;
}

async function toJpeg(body: Buffer): Promise<Buffer> {
  const type = detectVehiclePhotoMimeType(body);
  if (type === 'application/octet-stream') {
    throw new UnsupportedMediaTypeException({
      code: 'VEHICLE_DOCUMENT_TYPE_UNSUPPORTED',
      message: 'Only PDF, JPEG, PNG, WebP or HEIC files are allowed.',
    });
  }
  const pixels = type === 'image/heic' ? await convertHeicToJpeg(body) : body;
  const processed = await processUploadImage(pixels, {
    main: DEFAULT_VEHICLE_MEDIA_MAIN_LIMITS,
    limitInputPixels: VEHICLE_MEDIA_MAX_INPUT_PIXELS,
  }).catch((error: unknown) => {
    if (error instanceof ServiceUnavailableException) throw error;
    throw vehiclePhotoUnreadable();
  });
  return processed.main.bytes;
}

/** multer reads the multipart filename as latin1. */
function fileName(file: VehicleDocumentUpload, extension: string): string {
  return sanitizePurchaseDocumentFilename(
    file?.originalname
      ? Buffer.from(file.originalname, 'latin1').toString('utf8')
      : undefined,
    extension,
  );
}
