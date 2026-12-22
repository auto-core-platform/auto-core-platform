import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  WorkshopCheckInStatus,
  WorkshopMediaPurpose,
} from '@prisma/client';
import { detachPhotoFromDamageMarkers } from './workshop-check-in-damage-markers.js';
import {
  lockDraftAtRevision,
  staleRevisionError,
} from './workshop-check-in-media-persist.js';
import { CHECK_IN_ERROR_CODES } from './workshop-check-in.rules.js';

export type CheckInMediaDeleteParams = {
  tenantId: string;
  orderId: string;
  checkInId: string;
  mediaId: string;
  expectedRevision: number;
};

/**
 * Transaction body: lock the DRAFT check-in, delete one photo row, detach it from the damage
 * markers and bump the revision. Returns the storage object the caller may remove.
 */
export async function deleteCheckInPhotoInTransaction(
  tx: Prisma.TransactionClient,
  params: CheckInMediaDeleteParams,
): Promise<{
  revision: number;
  storage_bucket: string;
  storage_key: string;
}> {
  const { tenantId, checkInId, mediaId } = params;
  const draft = await lockDraftAtRevision(tx, params);

  const photo = await tx.workshopMedia.findFirst({
    where: {
      tenant_id: tenantId,
      id: mediaId,
      check_in_id: checkInId,
      purpose: WorkshopMediaPurpose.CHECK_IN,
    },
    select: { storage_bucket: true, storage_key: true },
  });
  if (!photo) {
    throw new NotFoundException({
      code: CHECK_IN_ERROR_CODES.CHECK_IN_MEDIA_NOT_FOUND,
      message: 'Check-in photo not found.',
    });
  }

  const tyreReadings = await tx.tyreWheelReading.count({
    where: { tenant_id: tenantId, media_id: mediaId },
  });
  if (tyreReadings > 0) {
    throw new ConflictException({
      code: CHECK_IN_ERROR_CODES.CHECK_IN_MEDIA_IN_USE,
      message: 'The photo belongs to a saved tyre report.',
    });
  }

  const current = await tx.workshopCheckIn.findFirst({
    where: { tenant_id: tenantId, id: checkInId },
    select: { damage_markers_json: true },
  });
  await tx.workshopMedia.delete({
    where: { tenant_id: tenantId, id: mediaId },
  });
  const revision = draft.revision + 1;
  const { count } = await tx.workshopCheckIn.updateMany({
    where: {
      tenant_id: tenantId,
      id: checkInId,
      status: WorkshopCheckInStatus.DRAFT,
      revision: params.expectedRevision,
    },
    data: {
      revision,
      damage_markers_json: detachPhotoFromDamageMarkers(
        current?.damage_markers_json ?? [],
        mediaId,
      ),
    },
  });
  if (count !== 1) {
    throw staleRevisionError();
  }
  return { revision, ...photo };
}
