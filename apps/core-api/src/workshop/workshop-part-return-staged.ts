import { syncLinkedCoreLines } from './workshop-core-lines.js';
import { keepFlatDiscountShare } from './workshop-line-discount.js';
import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import type { AtpService } from '../inventory/atp.service.js';
import type { LedgerService } from '../inventory/ledger.service.js';
import { lockRequisitionReservations } from '../parts-requisition/parts-requisition-lifecycle.locking.js';
import { releaseStagedReservationStock } from '../parts-requisition/parts-requisition-lifecycle.release.js';
import {
  isActiveSlice,
  recomputeRequisitionStatus,
} from '../parts-requisition/parts-requisition.helpers.js';

export const WORKSHOP_PART_RETURN_QUANTITY_INVALID =
  'WORKSHOP_PART_RETURN_QUANTITY_INVALID';

const ZERO = new Prisma.Decimal(0);

export interface ReturnStagedLineParams {
  tenantId: string;
  siteId: string;
  taskId: string;
  lineItemId: string;
  catalogItemId: string | null;
  stagingLocationId: string | null;
  lineQuantity: Prisma.Decimal;
  lineStatus: WorkshopPartLineExecutionStatus | null;
  returnLocationId: string;
  quantity?: number;
  stillNeeded: boolean;
  ledger: LedgerService;
  /**
   * Set when the appointment of a planned order moved (AUT-4079): a part that is still needed is reserved for the
   * line again in the return bin. Ignored when it is not needed (AUT-4402).
   */
  keepDemand?: { atp: AtpService };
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
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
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
): PartsReservationStatus {
  const remaining = new Prisma.Decimal(reservation.quantity)
    .sub(reservation.quantity_consumed)
    .sub(reservation.quantity_returned)
    .sub(take);
  if (remaining.lte(ZERO)) {
    return new Prisma.Decimal(reservation.quantity_consumed).gt(ZERO)
      ? PartsReservationStatus.FULFILLED
      : PartsReservationStatus.CANCELLED;
  }
  // A partially staged OPEN/ORDERED slice stays as it is: picking and ATP release only see that status.
  if (new Prisma.Decimal(reservation.quantity_staged).sub(take).gt(ZERO)) {
    return reservation.status;
  }
  return reservation.purchase_order_item_id
    ? PartsReservationStatus.ORDERED
    : PartsReservationStatus.OPEN;
}

async function returnReservationSlice(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    catalogItemId: string;
    stagingLocationId: string;
    returnLocationId: string;
    reservation: StagedReservationRow;
    take: Prisma.Decimal;
    ledger: LedgerService;
  },
): Promise<string | null> {
  const { tenantId, reservation, take } = params;

  // Same location check and ledger pair as the release on line removal and order cancel (AUT-3124).
  await releaseStagedReservationStock(tx, {
    tenantId,
    siteId: params.siteId,
    line: {
      catalog_item_id: params.catalogItemId,
      workshop_task: {
        workshop_order: { staging_location_id: params.stagingLocationId },
      },
    },
    reservation,
    staged: take,
    returnLocationId: params.returnLocationId,
    ledgerService: params.ledger,
  });

  const status = nextReservationStatus(reservation, take);
  const detach =
    status === PartsReservationStatus.CANCELLED &&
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

function lineStatusAfterReturn(params: {
  allReservations: ReadonlyArray<Parameters<typeof isActiveSlice>[0]>;
  consumed: Prisma.Decimal;
  newLineQuantity: Prisma.Decimal;
  stillNeeded: boolean;
  lineStatus: WorkshopPartLineExecutionStatus | null;
}): WorkshopPartLineExecutionStatus {
  const { allReservations, consumed, newLineQuantity } = params;
  if (!allReservations.some(isActiveSlice)) {
    if (newLineQuantity.lte(ZERO)) {
      return WorkshopPartLineExecutionStatus.CANCELLED;
    }
    // Only when the issued quantity covers the line: a raised line still has parts to pick.
    if (consumed.gt(ZERO) && consumed.gte(newLineQuantity)) {
      return WorkshopPartLineExecutionStatus.CONSUMED;
    }
  }
  const hasStaged = allReservations.some(
    (r) => isActiveSlice(r) && new Prisma.Decimal(r.quantity_staged).gt(ZERO),
  );
  // Only staged quantity left the line, so a fully staged line stays STAGED and a partial one stays to be picked.
  // A still needed part is missing from the tote again, so its line goes back to picking.
  return hasStaged && !params.stillNeeded
    ? (params.lineStatus ?? WorkshopPartLineExecutionStatus.STAGED)
    : WorkshopPartLineExecutionStatus.PENDING_PICK;
}

async function updateLineItemAfterReturn(
  tx: Prisma.TransactionClient,
  params: ReturnStagedLineParams,
  requestedReturn: Prisma.Decimal,
): Promise<Prisma.Decimal> {
  const { tenantId, taskId, lineItemId, lineQuantity, lineStatus } = params;
  const { stillNeeded } = params;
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
  // Still needed: the line keeps its quantity, so the returned part is open demand again (AUT-4402).
  const newLineQuantity = stillNeeded
    ? new Prisma.Decimal(lineQuantity)
    : Prisma.Decimal.max(
        consumed,
        new Prisma.Decimal(lineQuantity).sub(requestedReturn),
      );
  const nextLineStatus = lineStatusAfterReturn({
    allReservations,
    consumed,
    newLineQuantity,
    stillNeeded,
    lineStatus,
  });

  await keepFlatDiscountShare(tx, tenantId, lineItemId, newLineQuantity);
  await tx.workshopTaskLineItem.updateMany({
    where: { tenant_id: tenantId, id: lineItemId },
    data: {
      quantity: newLineQuantity,
      part_execution_status: nextLineStatus,
    },
  });

  await syncLinkedCoreLines(tx, tenantId, taskId);
  await tx.workshopTask.updateMany({
    where: { id: taskId, tenant_id: tenantId },
    data: { line_items_version: { increment: 1 } },
  });
  return newLineQuantity;
}

/** New open reservation on the return bin, so the stock stays held for the line until it is picked again. */
async function reserveReturnedQuantity(
  tx: Prisma.TransactionClient,
  params: ReturnStagedLineParams & { catalogItemId: string },
  atp: AtpService,
  quantity: Prisma.Decimal,
): Promise<void> {
  const { tenantId, siteId, lineItemId, catalogItemId, returnLocationId } =
    params;
  const stock = await tx.inventoryStock.findFirstOrThrow({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: catalogItemId,
      location_id: returnLocationId,
    },
    select: { id: true },
  });
  await atp.reserveOnHand({ stockId: stock.id, quantity, siteId }, tx);
  await tx.partsReservation.create({
    data: {
      tenant_id: tenantId,
      workshop_task_line_item_id: lineItemId,
      quantity,
      kind: PartsReservationKind.ON_HAND,
      status: PartsReservationStatus.OPEN,
      location_id: returnLocationId,
    },
  });
}

/**
 * Returns full or partial staged quantity of a workshop part line from the job tote back to a storage bin.
 * Records TRANSFER_OUT / TRANSFER_IN with `partsReservationId` so the inventory ledger links to the work order.
 * The caller must lock the task and the line before reading `lineQuantity` and `lineStatus`, otherwise two
 * concurrent returns compute the new line quantity from the same old value.
 */
export async function returnStagedLineQuantity(
  tx: Prisma.TransactionClient,
  params: ReturnStagedLineParams,
): Promise<{
  returned: Prisma.Decimal;
  remainingStaged: Prisma.Decimal;
  lineQuantity: Prisma.Decimal;
}> {
  const {
    tenantId,
    siteId,
    lineItemId,
    catalogItemId,
    stagingLocationId,
    returnLocationId,
    quantity,
    ledger,
  } = params;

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
      siteId,
      catalogItemId,
      stagingLocationId,
      returnLocationId,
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

  const keepDemand = params.stillNeeded ? params.keepDemand : undefined;
  if (keepDemand) {
    await reserveReturnedQuantity(
      tx,
      { ...params, catalogItemId },
      keepDemand.atp,
      requestedReturn,
    );
  }
  const lineQuantity = await updateLineItemAfterReturn(
    tx,
    params,
    requestedReturn,
  );

  return {
    lineQuantity,
    returned: requestedReturn,
    remainingStaged: totalStaged.sub(requestedReturn),
  };
}
