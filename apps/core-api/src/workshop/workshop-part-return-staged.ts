import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  LocationType,
  PartsReservationStatus,
  Prisma,
  TransactionType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import type { LedgerService } from '../inventory/ledger.service.js';
import {
  lockRequisitionLine,
  lockRequisitionReservations,
  lockRequisitionTask,
} from '../parts-requisition/parts-requisition-lifecycle.locking.js';
import {
  isActiveSlice,
  recomputeRequisitionStatus,
} from '../parts-requisition/parts-requisition.helpers.js';

export const WORKSHOP_PART_RETURN_QUANTITY_INVALID =
  'WORKSHOP_PART_RETURN_QUANTITY_INVALID';
export const WORKSHOP_PART_RETURN_LOCATION_UNAVAILABLE =
  'WORKSHOP_PART_RETURN_LOCATION_UNAVAILABLE';

const ZERO = new Prisma.Decimal(0);

export interface ReturnStagedLineParams {
  tenantId: string;
  siteId: string;
  taskId: string;
  lineItemId: string;
  catalogItemId: string | null;
  stagingLocationId: string | null;
  lineQuantity: Prisma.Decimal;
  returnLocationId: string;
  quantity?: number;
  ledger: LedgerService;
}

type StagedReservationRow = {
  id: string;
  status: PartsReservationStatus;
  quantity: Prisma.Decimal;
  quantity_staged: Prisma.Decimal;
  quantity_consumed: Prisma.Decimal;
  quantity_returned: Prisma.Decimal;
  tote_cost_basis: Prisma.Decimal | null;
  purchase_order_item_id: string | null;
  detached_at: Date | null;
  requisition_line: { requisition_id: string } | null;
};

async function assertValidReturnLocation(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  returnLocationId: string,
): Promise<string> {
  const returnLocation = await tx.storageLocation.findFirst({
    where: {
      id: returnLocationId,
      tenant_id: tenantId,
      site_id: siteId,
      deletedAt: null,
      type: LocationType.bin,
      site: { is_active: true },
    },
    select: { id: true },
  });
  if (!returnLocation) {
    throw new UnprocessableEntityException({
      code: WORKSHOP_PART_RETURN_LOCATION_UNAVAILABLE,
      message: 'Return location is not available in the active site.',
    });
  }
  return returnLocation.id;
}

async function loadStagedReservations(
  tx: Prisma.TransactionClient,
  tenantId: string,
  lineItemId: string,
): Promise<StagedReservationRow[]> {
  const rows = await tx.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_line_item_id: lineItemId,
      status: {
        in: [
          PartsReservationStatus.OPEN,
          PartsReservationStatus.ORDERED,
          PartsReservationStatus.STAGED,
        ],
      },
      quantity_staged: { gt: ZERO },
    },
    orderBy: [{ createdAt: 'desc' }],
    select: {
      id: true,
      status: true,
      quantity: true,
      quantity_staged: true,
      quantity_consumed: true,
      quantity_returned: true,
      tote_cost_basis: true,
      purchase_order_item_id: true,
      detached_at: true,
      requisition_line: { select: { requisition_id: true } },
    },
  });
  if (rows.length === 0) {
    throw new UnprocessableEntityException({
      code: 'WORKSHOP_PART_NOT_STAGED',
      message: 'No staged parts to return for this line.',
    });
  }
  await lockRequisitionReservations(
    tx,
    tenantId,
    rows.map((r) => r.id),
  );
  return rows;
}

function nextReservationStatus(
  reservation: StagedReservationRow,
  take: Prisma.Decimal,
): { status: PartsReservationStatus; isCancelled: boolean } {
  const remaining = new Prisma.Decimal(reservation.quantity)
    .sub(reservation.quantity_consumed)
    .sub(reservation.quantity_returned)
    .sub(take);
  if (remaining.lte(ZERO)) {
    return { status: PartsReservationStatus.CANCELLED, isCancelled: true };
  }
  const stagedAfter = new Prisma.Decimal(reservation.quantity_staged).sub(take);
  if (stagedAfter.gt(ZERO)) {
    return { status: PartsReservationStatus.STAGED, isCancelled: false };
  }
  return {
    status: reservation.purchase_order_item_id
      ? PartsReservationStatus.ORDERED
      : PartsReservationStatus.OPEN,
    isCancelled: false,
  };
}

async function returnReservationSlice(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    catalogItemId: string;
    stagingLocationId: string;
    returnLocationId: string;
    reservation: StagedReservationRow;
    take: Prisma.Decimal;
    ledger: LedgerService;
  },
): Promise<string | null> {
  const {
    tenantId,
    catalogItemId,
    stagingLocationId,
    returnLocationId,
    reservation,
    take,
    ledger,
  } = params;

  await ledger.recordTransactions(
    [
      {
        itemId: catalogItemId,
        locationId: stagingLocationId,
        quantity: take.negated(),
        type: TransactionType.TRANSFER_OUT,
        referenceId: `WO-RELEASE-${reservation.id}`,
        costBasis: reservation.tote_cost_basis,
        partsReservationId: reservation.id,
      },
      {
        itemId: catalogItemId,
        locationId: returnLocationId,
        quantity: take,
        type: TransactionType.TRANSFER_IN,
        referenceId: `WO-RELEASE-${reservation.id}`,
        costBasis: reservation.tote_cost_basis,
        partsReservationId: reservation.id,
      },
    ],
    tx,
  );

  const { status, isCancelled } = nextReservationStatus(reservation, take);
  const detach =
    isCancelled &&
    reservation.purchase_order_item_id &&
    !reservation.detached_at;

  const updated = await tx.partsReservation.updateMany({
    where: {
      tenant_id: tenantId,
      id: reservation.id,
      status: reservation.status,
      quantity_staged: reservation.quantity_staged,
    },
    data: {
      quantity_returned: { increment: take },
      quantity_staged: { decrement: take },
      status,
      ...(detach ? { detached_at: new Date() } : {}),
    },
  });
  if (updated.count !== 1) {
    throw new ConflictException('Reservation changed during return.');
  }
  return reservation.requisition_line?.requisition_id ?? null;
}

async function updateLineItemAfterReturn(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
  lineItemId: string,
  lineQuantity: Prisma.Decimal,
  requestedReturn: Prisma.Decimal,
): Promise<void> {
  const allReservations = await tx.partsReservation.findMany({
    where: { tenant_id: tenantId, workshop_task_line_item_id: lineItemId },
    select: {
      status: true,
      quantity: true,
      quantity_consumed: true,
      quantity_returned: true,
      quantity_staged: true,
    },
  });

  const consumed = allReservations.reduce(
    (sum, r) => sum.add(r.quantity_consumed),
    ZERO,
  );
  const newLineQuantity = Prisma.Decimal.max(
    consumed,
    new Prisma.Decimal(lineQuantity).sub(requestedReturn),
  );
  const hasActiveSlices = allReservations.some(isActiveSlice);
  const hasStaged = allReservations.some(
    (r) => isActiveSlice(r) && new Prisma.Decimal(r.quantity_staged).gt(ZERO),
  );

  let nextLineStatus: WorkshopPartLineExecutionStatus =
    WorkshopPartLineExecutionStatus.PENDING_PICK;
  if (!hasActiveSlices && newLineQuantity.lte(ZERO)) {
    nextLineStatus = WorkshopPartLineExecutionStatus.CANCELLED;
  } else if (!hasActiveSlices && consumed.gt(ZERO)) {
    nextLineStatus = WorkshopPartLineExecutionStatus.CONSUMED;
  } else if (hasStaged) {
    nextLineStatus = WorkshopPartLineExecutionStatus.STAGED;
  }

  await tx.workshopTaskLineItem.updateMany({
    where: { tenant_id: tenantId, id: lineItemId },
    data: {
      quantity: newLineQuantity,
      part_execution_status: nextLineStatus,
    },
  });

  await tx.workshopTask.updateMany({
    where: { id: taskId, tenant_id: tenantId },
    data: { line_items_version: { increment: 1 } },
  });
}

/**
 * Returns full or partial staged quantity of a workshop part line from the job tote back to a storage bin.
 * Records TRANSFER_OUT / TRANSFER_IN with `partsReservationId` so the inventory ledger links to the work order.
 */
export async function returnStagedLineQuantity(
  tx: Prisma.TransactionClient,
  params: ReturnStagedLineParams,
): Promise<{ returned: Prisma.Decimal; remainingStaged: Prisma.Decimal }> {
  const {
    tenantId,
    siteId,
    taskId,
    lineItemId,
    catalogItemId,
    stagingLocationId,
    lineQuantity,
    returnLocationId,
    quantity,
    ledger,
  } = params;

  await lockRequisitionTask(tx, tenantId, taskId);
  await lockRequisitionLine(tx, tenantId, lineItemId);

  const validBinId = await assertValidReturnLocation(
    tx,
    tenantId,
    siteId,
    returnLocationId,
  );
  if (!stagingLocationId || !catalogItemId) {
    throw new UnprocessableEntityException({
      code: 'WORKSHOP_PART_NOT_STAGED',
      message: 'Line item is not linked to a job tote.',
    });
  }

  const stagedReservations = await loadStagedReservations(
    tx,
    tenantId,
    lineItemId,
  );
  const totalStaged = stagedReservations.reduce(
    (sum, r) => sum.add(r.quantity_staged),
    ZERO,
  );
  const requestedReturn =
    quantity !== undefined ? new Prisma.Decimal(quantity) : totalStaged;

  if (requestedReturn.lte(ZERO) || requestedReturn.gt(totalStaged)) {
    throw new UnprocessableEntityException({
      code: WORKSHOP_PART_RETURN_QUANTITY_INVALID,
      message:
        'Return quantity must be positive and at most the staged quantity.',
    });
  }

  let remainingToReturn = requestedReturn;
  const requisitionIds = new Set<string>();

  for (const reservation of stagedReservations) {
    if (remainingToReturn.lte(ZERO)) break;
    const take = Prisma.Decimal.min(
      remainingToReturn,
      new Prisma.Decimal(reservation.quantity_staged),
    );
    if (take.lte(ZERO)) continue;
    const reqId = await returnReservationSlice(tx, {
      tenantId,
      catalogItemId,
      stagingLocationId,
      returnLocationId: validBinId,
      reservation,
      take,
      ledger,
    });
    if (reqId) requisitionIds.add(reqId);
    remainingToReturn = remainingToReturn.sub(take);
  }

  for (const requisitionId of requisitionIds) {
    await recomputeRequisitionStatus(tx, tenantId, requisitionId);
  }

  await updateLineItemAfterReturn(
    tx,
    tenantId,
    taskId,
    lineItemId,
    lineQuantity,
    requestedReturn,
  );

  return {
    returned: requestedReturn,
    remainingStaged: totalStaged.sub(requestedReturn),
  };
}
