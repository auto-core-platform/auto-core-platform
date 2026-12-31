import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { MechanicMediaStorage } from '../mechanic/mechanic-media.storage.js';
import { processUploadImage } from '../common/media/image-processing.js';
import { CHECK_IN_PHOTO_MAIN_LIMITS } from '../workshop/workshop-check-in-photo-limits.js';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function resolveUploadId(raw?: string): string {
  const trimmed = raw?.trim();
  if (!trimmed) return randomUUID();
  if (!UUID_RE.test(trimmed)) {
    throw new BadRequestException('client_upload_id must be a valid UUID.');
  }
  return trimmed;
}

export async function normalizeTyrePhoto(buffer: Buffer): Promise<Buffer> {
  try {
    const processed = await processUploadImage(buffer, {
      main: CHECK_IN_PHOTO_MAIN_LIMITS,
    });
    return processed.main.bytes;
  } catch (error) {
    if (error instanceof ServiceUnavailableException) throw error;
    throw new UnprocessableEntityException({
      code: 'TYRE_MEASUREMENT_MEDIA_INVALID',
      message: 'Tyre photo could not be processed.',
    });
  }
}

/** Signed read URL of a stored photo; `null` when the bucket cannot sign (the photo is then listed without preview). */
export function signedPreviewUrl(
  storage: MechanicMediaStorage,
  row: { storage_bucket: string; storage_key: string; mime_type: string },
): Promise<string | null> {
  return storage
    .generateSignedReadUrl(row.storage_bucket, row.storage_key, row.mime_type)
    .catch(() => null);
}
