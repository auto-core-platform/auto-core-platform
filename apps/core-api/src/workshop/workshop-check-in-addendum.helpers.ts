import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  WorkshopCheckInStatus,
  WorkshopOrderStatus,
  type Prisma,
  type WorkshopCheckInAddendum,
} from '@prisma/client';
import type { CreateWorkshopCheckInAddendumDto } from './dto/workshop-check-in-addendum.dto.js';
import { uploadIdReusedError } from './workshop-check-in-media-persist.js';
import { CHECK_IN_ERROR_CODES } from './workshop-check-in.rules.js';

export type CheckInAddendumPhoto = {
  storage_bucket: string;
  storage_key: string;
  mime_type: string;
  size_bytes: number;
};

export function readAddendumPhotos(
  value: Prisma.JsonValue,
): CheckInAddendumPhoto[] {
  return Array.isArray(value)
    ? (value as unknown as CheckInAddendumPhoto[])
    : [];
}

function invalidAddendum(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: CHECK_IN_ERROR_CODES.CHECK_IN_ADDENDUM_INVALID,
    message: 'The addendum is incomplete.',
  });
}

/**
 * The text and whether the customer signs. A damage needs zone and type; a signature needs name, image and
 * acknowledgement together, so a half-given one is never stored as "without signature".
 */
export function parseAddendumRequest(
  dto: CreateWorkshopCheckInAddendumDto,
  hasSignatureFile: boolean,
): { text: string; signedByName: string | null } {
  const text = dto.text.trim();
  const signedByName = dto.signed_by_name?.trim() || null;
  const signatureParts = [
    hasSignatureFile,
    signedByName !== null,
    Boolean(dto.acknowledgement_version),
  ];
  if (
    !text ||
    Boolean(dto.zone_id) !== Boolean(dto.damage_type) ||
    new Set(signatureParts).size > 1
  ) {
    throw invalidAddendum();
  }
  return { text, signedByName };
}

/** Only a completed check-in of an order that is not cancelled takes an addendum. */
export function assertAddendumAllowed(
  orderStatus: WorkshopOrderStatus | undefined,
  checkInStatus: WorkshopCheckInStatus | undefined,
): void {
  if (!orderStatus || !checkInStatus) {
    throw new NotFoundException('Workshop check-in not found');
  }
  if (orderStatus === WorkshopOrderStatus.CANCELLED) {
    throw new ConflictException({
      code: CHECK_IN_ERROR_CODES.CHECK_IN_ADDENDUM_ORDER_CANCELLED,
      message: 'The order is cancelled.',
    });
  }
  if (checkInStatus !== WorkshopCheckInStatus.COMPLETED) {
    throw new ConflictException({
      code: CHECK_IN_ERROR_CODES.CHECK_IN_ADDENDUM_NOT_COMPLETED,
      message: 'An addendum is possible once the check-in is completed.',
    });
  }
}

/** A repeated request gets the stored record; the same id with other content is refused. */
export function assertSameAddendum(
  existing: WorkshopCheckInAddendum,
  checkInId: string,
  request: { text: string; signedByName: string | null },
): void {
  if (
    existing.check_in_id !== checkInId ||
    existing.text !== request.text ||
    existing.signed_by_name !== request.signedByName
  ) {
    throw uploadIdReusedError();
  }
}
