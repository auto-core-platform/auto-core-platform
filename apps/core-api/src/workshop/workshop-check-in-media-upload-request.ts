import {
  BadRequestException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { WorkshopMediaPurpose } from '@prisma/client';
import { processUploadImage } from '../common/media/image-processing.js';
import { CHECK_IN_ERROR_CODES } from './workshop-check-in.rules.js';
import { assertMcpWorkshopMediaUploadDeclared } from './workshop-check-in-media-validation.js';
import {
  CHECK_IN_PHOTO_LIMIT_INPUT_PIXELS,
  CHECK_IN_PHOTO_MAIN_LIMITS,
} from './workshop-check-in-photo-limits.js';
import { CHECK_IN_SIGNATURE_MAX_BYTES } from './workshop-check-in-signature-limits.js';
import { reencodeCheckInSignaturePng } from './workshop-check-in-signature-upload.js';

const CLIENT_UPLOAD_ID_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type CheckInMediaUploadInput = {
  file: Express.Multer.File | undefined;
  clientUploadId: string;
  purpose: string;
  expectedRevision: number;
};

export type ValidatedCheckInMediaUpload = {
  file: Express.Multer.File;
  isSignature: boolean;
  clientUploadId: string;
  expectedPurpose: WorkshopMediaPurpose;
  declaredMime: string;
};

export type ProcessedCheckInMedia = {
  bytes: Buffer;
  mimeType: string;
};

function invalidMedia(message: string): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: CHECK_IN_ERROR_CODES.CHECK_IN_MEDIA_INVALID,
    message,
  });
}

/** Synchronous request checks: file present, purpose, client upload id, declared mime and size. */
export function validateCheckInMediaUploadRequest(
  input: CheckInMediaUploadInput,
): ValidatedCheckInMediaUpload {
  const file = input.file;
  if (!file?.buffer?.length) {
    throw new BadRequestException('Multipart field "file" is required.');
  }
  if (input.purpose !== 'CHECK_IN' && input.purpose !== 'CHECK_IN_SIGNATURE') {
    throw new BadRequestException(
      'purpose must be CHECK_IN or CHECK_IN_SIGNATURE.',
    );
  }
  const isSignature = input.purpose === 'CHECK_IN_SIGNATURE';
  const clientUploadId = input.clientUploadId?.trim();
  if (!clientUploadId) {
    throw new BadRequestException('client_upload_id is required.');
  }
  if (!CLIENT_UPLOAD_ID_UUID_RE.test(clientUploadId)) {
    throw new BadRequestException('client_upload_id must be a valid UUID.');
  }

  const declaredMime = file.mimetype || 'application/octet-stream';
  assertMcpWorkshopMediaUploadDeclared(declaredMime, file.size);

  return {
    file,
    isSignature,
    clientUploadId,
    declaredMime,
    expectedPurpose: isSignature
      ? WorkshopMediaPurpose.CHECK_IN_SIGNATURE
      : WorkshopMediaPurpose.CHECK_IN,
  };
}

/** Normalises the uploaded image: signature PNG re-encode or photo JPEG processing. */
export async function processCheckInMediaBytes(
  request: ValidatedCheckInMediaUpload,
): Promise<ProcessedCheckInMedia> {
  if (request.isSignature) {
    return processSignature(request);
  }
  return processPhoto(request);
}

async function processSignature(
  request: ValidatedCheckInMediaUpload,
): Promise<ProcessedCheckInMedia> {
  if (request.declaredMime !== 'image/png') {
    throw invalidMedia('Check-in signature must be a PNG image.');
  }
  let bytes: Buffer;
  try {
    bytes = await reencodeCheckInSignaturePng(request.file.buffer);
  } catch {
    throw invalidMedia('Check-in signature could not be processed.');
  }
  if (bytes.length > CHECK_IN_SIGNATURE_MAX_BYTES) {
    throw invalidMedia('Check-in signature could not be processed.');
  }
  return { bytes, mimeType: 'image/png' };
}

async function processPhoto(
  request: ValidatedCheckInMediaUpload,
): Promise<ProcessedCheckInMedia> {
  try {
    const processed = await processUploadImage(request.file.buffer, {
      main: CHECK_IN_PHOTO_MAIN_LIMITS,
      limitInputPixels: CHECK_IN_PHOTO_LIMIT_INPUT_PIXELS,
    });
    return { bytes: processed.main.bytes, mimeType: 'image/jpeg' };
  } catch (error) {
    // The offline queue drops a photo for good on CHECK_IN_MEDIA_INVALID, but repeats a 503.
    if (error instanceof ServiceUnavailableException) throw error;
    throw invalidMedia('Check-in photo could not be processed.');
  }
}
