import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, WorkshopCheckInStatus } from '@prisma/client';
import {
  buildWorkshopCheckInEvidenceSnapshot,
  hashWorkshopCheckInEvidenceSnapshot,
} from './workshop-check-in-evidence-snapshot.js';
import { loadCheckInProtocolFacts } from './workshop-check-in-protocol-facts.js';
import { CHECK_IN_ERROR_CODES } from './workshop-check-in.rules.js';

export type FrozenCheckInRow = Prisma.WorkshopCheckInGetPayload<object>;

/**
 * The Annahme records km and fuel, or that they are not readable (AUT-3912); a draft with neither cannot be frozen
 * into signed evidence.
 */
export function requireCheckInVehicleValues(row: FrozenCheckInRow): {
  odometer: number | null;
  fuel_level: number | null;
} {
  if (
    (row.odometer === null && !row.odometer_unreadable) ||
    (row.fuel_level === null && !row.fuel_level_unreadable)
  ) {
    throw new UnprocessableEntityException({
      code: CHECK_IN_ERROR_CODES.CHECK_IN_VEHICLE_VALUES_REQUIRED,
      message: 'Odometer and fuel level are required to complete check-in.',
    });
  }
  return { odometer: row.odometer, fuel_level: row.fuel_level };
}

/** Required checklist items need an OK/Mangel verdict before the Annahme is frozen as evidence. */
export async function requireCheckInChecklistAnswered(
  tx: Prisma.TransactionClient,
  params: { tenantId: string; existing: FrozenCheckInRow },
): Promise<void> {
  const { tenantId, existing } = params;
  if (!existing.inspection_id) return;
  const open = await tx.workshopInspectionItem.count({
    where: {
      tenant_id: tenantId,
      workshop_inspection_id: existing.inspection_id,
      passed: null,
      inspection_template_item: { is_required: true },
    },
  });
  if (open > 0) {
    throw new UnprocessableEntityException({
      code: CHECK_IN_ERROR_CODES.CHECK_IN_CHECKLIST_INCOMPLETE,
      message:
        'Mark every required checklist item OK or Mangel before completing check-in.',
    });
  }
}

/** Loads media + checklist evidence and builds the frozen snapshot. */
export async function buildFrozenSnapshot(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    existing: FrozenCheckInRow;
    completedAt: Date;
    completedByUserId: string | null;
    signature: Parameters<
      typeof buildWorkshopCheckInEvidenceSnapshot
    >[0]['signature'];
  },
) {
  const { tenantId, existing } = params;
  const media = await tx.workshopMedia.findMany({
    where: { tenant_id: tenantId, check_in_id: existing.id },
    select: {
      id: true,
      purpose: true,
      mime_type: true,
      size_bytes: true,
      storage_bucket: true,
      storage_key: true,
      caption: true,
    },
    orderBy: { id: 'asc' },
  });

  const checklistItems = existing.inspection_id
    ? await tx.workshopInspectionItem.findMany({
        where: {
          tenant_id: tenantId,
          workshop_inspection_id: existing.inspection_id,
        },
        select: {
          id: true,
          label_snapshot: true,
          passed: true,
          notes: true,
          inspection_template_item: { select: { sort_order: true } },
        },
        orderBy: [
          { inspection_template_item: { sort_order: 'asc' } },
          { id: 'asc' },
        ],
      })
    : [];

  const protocol = await loadCheckInProtocolFacts(tx, {
    tenantId,
    siteId: params.siteId,
    orderId: existing.workshop_order_id,
  });

  const snapshot = buildWorkshopCheckInEvidenceSnapshot({
    row: { ...existing, ...requireCheckInVehicleValues(existing) },
    media,
    checklistItems: checklistItems.map((item) => ({
      id: item.id,
      label_snapshot: item.label_snapshot,
      passed: item.passed,
      notes: item.notes,
      sort_order: item.inspection_template_item?.sort_order ?? 0,
    })),
    completedAt: params.completedAt,
    completedByUserId: params.completedByUserId,
    signature: params.signature,
    protocol,
  });
  return {
    snapshot,
    contentSha256: hashWorkshopCheckInEvidenceSnapshot(snapshot),
  };
}

/**
 * Conditionally flips the draft to COMPLETED. Returns the frozen row, or the
 * latest row when another request won the race (caller decides what to return).
 */
export async function writeFrozenCheckIn(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    orderId: string;
    existing: FrozenCheckInRow;
    expectedRevision: number;
    data: Omit<
      Prisma.WorkshopCheckInUpdateManyMutationInput,
      'status' | 'revision'
    >;
  },
): Promise<
  | { outcome: 'written'; completed: FrozenCheckInRow }
  | { outcome: 'raced'; latest: FrozenCheckInRow }
> {
  const { tenantId, orderId, existing } = params;
  const nextRevision = existing.revision + 1;

  const { count } = await tx.workshopCheckIn.updateMany({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      id: existing.id,
      status: WorkshopCheckInStatus.DRAFT,
      revision: params.expectedRevision,
    },
    data: {
      ...params.data,
      status: WorkshopCheckInStatus.COMPLETED,
      revision: nextRevision,
    },
  });

  if (count === 0) {
    const latest = await tx.workshopCheckIn.findFirst({
      where: { tenant_id: tenantId, workshop_order_id: orderId },
    });
    if (!latest) {
      throw new NotFoundException('Workshop check-in not found');
    }
    return { outcome: 'raced', latest };
  }

  const completed = await tx.workshopCheckIn.findFirst({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      status: WorkshopCheckInStatus.COMPLETED,
      revision: nextRevision,
    },
  });
  if (!completed) {
    throw new ConflictException({
      code: CHECK_IN_ERROR_CODES.CHECK_IN_CONFLICT,
      message: 'Check-in completion raced with another request.',
    });
  }
  return { outcome: 'written', completed };
}

/**
 * AUT-3904: the signed km and fuel apply to the order (both writes are audit-logged with old and new value).
 * The vehicle record only moves up: the Annahme has no explicit confirmation for a lower reading.
 */
export async function applySignedVehicleValues(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    orderId: string;
    vehicleId: string;
    signed: FrozenCheckInRow;
  },
): Promise<void> {
  const { tenantId, siteId, orderId, vehicleId } = params;
  const { odometer, fuel_level } = requireCheckInVehicleValues(params.signed);
  await tx.workshopOrder.updateMany({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    data: {
      odometer,
      fuel_level,
      odometer_unreadable: odometer === null,
      fuel_level_unreadable: fuel_level === null,
    },
  });
  if (odometer === null) return;
  await tx.vehicle.updateMany({
    where: {
      id: vehicleId,
      tenant_id: tenantId,
      OR: [{ mileage: null }, { mileage: { lt: odometer } }],
    },
    data: { mileage: odometer },
  });
}
