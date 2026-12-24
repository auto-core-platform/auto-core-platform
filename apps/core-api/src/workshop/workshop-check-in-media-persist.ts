import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  WorkshopCheckInStatus,
  WorkshopMediaPurpose,
  WorkshopMediaUrlStrategy,
} from '@prisma/client';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { CHECK_IN_ERROR_CODES } from './workshop-check-in.rules.js';
import { assertCheckInAllowsMediaMutation } from './workshop-check-in-media-validation.js';
import { lockWorkshopCheckInForUpdate } from './workshop-check-in-lock.helpers.js';
import { resolveCheckInMediaUploaderEmployeeId } from './workshop-check-in-media-attribution.js';

export const checkInMediaRowSelect = {
  id: true,
  purpose: true,
  check_in_id: true,
  workshop_order_id: true,
  mime_type: true,
  size_bytes: true,
  storage_bucket: true,
  storage_key: true,
};

export type CheckInMediaRow = {
  id: string;
  purpose: WorkshopMediaPurpose;
  check_in_id: string | null;
  workshop_order_id: string;
  mime_type: string;
  size_bytes: number;
  storage_bucket: string;
  storage_key: string;
};

export type CheckInMediaPersistOutcome = {
  created: boolean;
  row: CheckInMediaRow;
  replacedSignatureRows: CheckInMediaRow[];
};

export type CheckInMediaPersistParams = {
  tenantContext: TenantContextService;
  tenantId: string;
  orderId: string;
  checkInId: string;
  clientUploadId: string;
  expectedPurpose: WorkshopMediaPurpose;
  expectedRevision: number;
  stored: { storageBucket: string; storageKey: string };
  mimeType: string;
  sizeBytes: number;
};

export function isSameCheckInUpload(
  row: {
    purpose: WorkshopMediaPurpose;
    check_in_id: string | null;
    workshop_order_id: string;
  },
  checkInId: string,
  orderId: string,
  purpose: WorkshopMediaPurpose,
): boolean {
  return (
    row.purpose === purpose &&
    row.check_in_id === checkInId &&
    row.workshop_order_id === orderId
  );
}

export function uploadIdReusedError(): ConflictException {
  return new ConflictException({
    code: CHECK_IN_ERROR_CODES.UPLOAD_ID_REUSED,
    message: 'client_upload_id was already used for different check-in media.',
  });
}

export function staleRevisionError(): ConflictException {
  return new ConflictException({
    code: CHECK_IN_ERROR_CODES.CHECK_IN_CONFLICT,
    message: 'Check-in revision is stale. Reload and retry.',
  });
}

/** Locks the check-in and asserts it is a DRAFT at the expected revision. */
export async function lockDraftAtRevision(
  tx: Prisma.TransactionClient,
  params: Pick<
    CheckInMediaPersistParams,
    'tenantId' | 'orderId' | 'checkInId' | 'expectedRevision'
  >,
): Promise<{ id: string; revision: number }> {
  const { tenantId, orderId, checkInId, expectedRevision } = params;
  const locked = await lockWorkshopCheckInForUpdate(tx, tenantId, checkInId);
  if (!locked || locked.workshop_order_id !== orderId) {
    throw new NotFoundException('Workshop check-in not found');
  }

  await assertCheckInAllowsMediaMutation(tx, tenantId, locked.id);

  const current = await tx.workshopCheckIn.findFirst({
    where: { tenant_id: tenantId, id: locked.id },
    select: { revision: true, status: true },
  });
  if (!current || current.status !== WorkshopCheckInStatus.DRAFT) {
    throw new ConflictException({
      code: CHECK_IN_ERROR_CODES.CHECK_IN_COMPLETED,
      message: 'Completed check-in records cannot be changed.',
    });
  }
  if (current.revision !== expectedRevision) {
    throw staleRevisionError();
  }
  return { id: locked.id, revision: current.revision };
}

/** Deletes every earlier signature row of the check-in (a new signature replaces them). */
async function deletePriorSignatures(
  tx: Prisma.TransactionClient,
  tenantId: string,
  checkInId: string,
  clientUploadId: string,
): Promise<CheckInMediaRow[]> {
  const priorSignatures = await tx.workshopMedia.findMany({
    where: {
      tenant_id: tenantId,
      check_in_id: checkInId,
      purpose: WorkshopMediaPurpose.CHECK_IN_SIGNATURE,
      id: { not: clientUploadId },
    },
    select: checkInMediaRowSelect,
  });
  const replaced: CheckInMediaRow[] = [];
  for (const prior of priorSignatures) {
    await tx.workshopMedia.delete({
      where: { tenant_id: tenantId, id: prior.id },
    });
    replaced.push(prior);
  }
  return replaced;
}

/**
 * Creates the media row. Returns the already-stored row when a concurrent request with the same
 * client_upload_id won the unique-id race; otherwise rethrows.
 */
async function createMediaRow(
  tx: Prisma.TransactionClient,
  params: CheckInMediaPersistParams,
  checkInId: string,
): Promise<{ row: CheckInMediaRow; raced: boolean }> {
  const { tenantId, orderId, clientUploadId, expectedPurpose } = params;
  const uploadedByEmployeeId = await resolveCheckInMediaUploaderEmployeeId(
    tx,
    params.tenantContext,
    tenantId,
  );
  try {
    const row = await tx.workshopMedia.create({
      data: {
        id: clientUploadId,
        tenant_id: tenantId,
        workshop_order_id: orderId,
        workshop_task_id: null,
        check_in_id: checkInId,
        uploaded_by_employee_id: uploadedByEmployeeId,
        purpose: expectedPurpose,
        storage_bucket: params.stored.storageBucket,
        storage_key: params.stored.storageKey,
        url_strategy: WorkshopMediaUrlStrategy.SIGNED,
        mime_type: params.mimeType,
        size_bytes: params.sizeBytes,
      },
      select: checkInMediaRowSelect,
    });
    return { row, raced: false };
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      const existing = await tx.workshopMedia.findFirst({
        where: { tenant_id: tenantId, id: clientUploadId },
        select: checkInMediaRowSelect,
      });
      if (
        existing &&
        isSameCheckInUpload(existing, checkInId, orderId, expectedPurpose)
      ) {
        return { row: existing, raced: true };
      }
    }
    throw error;
  }
}

/** Transaction body: lock, gate, create the media row and bump the check-in revision. */
export async function persistCheckInMediaInTransaction(
  tx: Prisma.TransactionClient,
  params: CheckInMediaPersistParams,
): Promise<CheckInMediaPersistOutcome> {
  const { tenantId, orderId, clientUploadId, expectedPurpose } = params;
  const draft = await lockDraftAtRevision(tx, params);

  const duplicate = await tx.workshopMedia.findFirst({
    where: { tenant_id: tenantId, id: clientUploadId },
    select: checkInMediaRowSelect,
  });
  if (duplicate) {
    if (!isSameCheckInUpload(duplicate, draft.id, orderId, expectedPurpose)) {
      throw uploadIdReusedError();
    }
    return { created: false, row: duplicate, replacedSignatureRows: [] };
  }

  const replacedSignatureRows =
    expectedPurpose === WorkshopMediaPurpose.CHECK_IN_SIGNATURE
      ? await deletePriorSignatures(tx, tenantId, draft.id, clientUploadId)
      : [];

  const { row, raced } = await createMediaRow(tx, params, draft.id);
  if (raced) {
    return { created: false, row, replacedSignatureRows: [] };
  }

  const { count } = await tx.workshopCheckIn.updateMany({
    where: {
      tenant_id: tenantId,
      id: draft.id,
      status: WorkshopCheckInStatus.DRAFT,
      revision: params.expectedRevision,
    },
    data: { revision: draft.revision + 1 },
  });
  if (count !== 1) {
    throw staleRevisionError();
  }

  return { created: true, row, replacedSignatureRows };
}
