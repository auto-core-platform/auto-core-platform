import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  InventoryCountScope,
  InventoryCountStatus,
  LocationType,
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import type { AuditService } from '../audit/audit.service.js';
import type { AtpService } from '../inventory/atp.service.js';
import { assertStockQuantityValid } from '../inventory/stock-quantity-unit.js';
import { allocateInventoryCountNumber } from '../inventory-count/inventory-count-number.util.js';
import { lockSiteCounts } from '../inventory-count/inventory-count-overlap.js';
import { transitionInventoryCount } from '../inventory-count/inventory-count-transitions.js';
import {
  lockRequisitionLine,
  lockRequisitionReservations,
  lockRequisitionStock,
  lockRequisitionTask,
} from '../parts-requisition/parts-requisition-lifecycle.locking.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import type { PickNotFoundResponseDto } from './dto/pick-not-found.dto.js';
import { PICK_WRITE_ORDER_STATUSES } from './workshop-pick-window.js';

import Decimal = Prisma.Decimal;

export interface PickNotFoundReport {
  tenantId: string;
  siteId: string;
  orderId: string;
  lineId: string;
  locationId: string;
  countedQuantity: Decimal;
  userId: string | null;
}

async function loadReportedLine(
  tx: Prisma.TransactionClient,
  report: PickNotFoundReport,
) {
  const { tenantId, siteId, orderId, lineId } = report;
  const line = await tx.workshopTaskLineItem.findFirst({
    where: {
      id: lineId,
      tenant_id: tenantId,
      type: WorkshopLineItemType.PART,
      part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      catalog_item_id: { not: null },
      workshop_task: {
        tenant_id: tenantId,
        workshop_order: {
          id: orderId,
          tenant_id: tenantId,
          site_id: siteId,
          status: { in: [...PICK_WRITE_ORDER_STATUSES] },
        },
      },
    },
    select: {
      id: true,
      workshop_task_id: true,
      catalog_item_id: true,
      catalog_item: { select: { unit: true } },
      workshop_task: {
        select: { workshop_order: { select: { order_number: true } } },
      },
    },
  });
  if (!line?.catalog_item_id || !line.catalog_item) {
    throw new NotFoundException(`Workshop part line ${lineId} not found`);
  }
  return {
    id: line.id,
    taskId: line.workshop_task_id,
    itemId: line.catalog_item_id,
    unit: line.catalog_item.unit,
    orderNumber: line.workshop_task.workshop_order.order_number,
  };
}

async function loadReportedStock(
  tx: Prisma.TransactionClient,
  report: PickNotFoundReport,
  itemId: string,
) {
  const { tenantId, siteId, locationId } = report;
  const stock = await tx.inventoryStock.findFirst({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: itemId,
      location_id: locationId,
      location: { deletedAt: null, type: LocationType.bin },
    },
    select: {
      id: true,
      quantity_on_hand: true,
      location: {
        select: { name: true, parent: { select: { name: true } } },
      },
    },
  });
  if (!stock) {
    throw new NotFoundException(`No stock of the article in this bin`);
  }
  return stock;
}

/**
 * The line's own reservation at the bin keeps at most what is really there, so the rest shows up in the parts demand
 * list. Quantity already staged into the tote stays reserved.
 */
async function shrinkLineReservations(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  report: PickNotFoundReport,
  stockId: string,
): Promise<boolean> {
  const { tenantId, siteId, lineId, locationId } = report;
  const where = {
    tenant_id: tenantId,
    workshop_task_line_item_id: lineId,
    location_id: locationId,
    kind: PartsReservationKind.ON_HAND,
    status: PartsReservationStatus.OPEN,
  };
  const candidates = await tx.partsReservation.findMany({
    where,
    select: { id: true },
  });
  await lockRequisitionReservations(
    tx,
    tenantId,
    candidates.map((candidate) => candidate.id),
  );
  const reservations = await tx.partsReservation.findMany({
    where,
    select: { id: true, quantity: true, quantity_received: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  let stillThere = report.countedQuantity;
  let released = new Decimal(0);
  for (const reservation of reservations) {
    const open = reservation.quantity.sub(reservation.quantity_received);
    const keep = Decimal.min(open, stillThere);
    stillThere = stillThere.sub(keep);
    const drop = open.sub(keep);
    if (drop.lte(0)) continue;
    released = released.add(drop);
    const total = reservation.quantity_received.add(keep);
    await tx.partsReservation.updateMany({
      where: { tenant_id: tenantId, id: reservation.id },
      data: total.lte(0)
        ? { status: PartsReservationStatus.CANCELLED }
        : {
            quantity: total,
            ...(keep.lte(0) ? { status: PartsReservationStatus.STAGED } : {}),
          },
    });
  }
  if (released.lte(0)) return false;
  await atp.releaseOnHand({ stockId, quantity: released, siteId }, tx);
  return true;
}

/**
 * A completed count never carries a recount mark: it goes back to counting first, like the reviewer's recount request
 * (`InventoryCountService.requestRecount`), so the line can be counted again before anything is posted.
 */
async function reopenCompletedCount(
  tx: Prisma.TransactionClient,
  audit: AuditService,
  report: PickNotFoundReport,
  countId: string,
  lineId: string,
): Promise<void> {
  const { tenantId, siteId } = report;
  await transitionInventoryCount(
    tx,
    { tenantId, siteId },
    countId,
    [InventoryCountStatus.COMPLETED],
    InventoryCountStatus.COUNTING,
    {
      completed_at: null,
      completed_by_user_id: null,
      finished_counter_ids: [],
    },
  );
  await audit.recordTenantMutation(
    {
      entityType: 'INVENTORY_COUNT',
      entityId: countId,
      action: AuditLogAction.UPDATE,
      source: 'inventory_count.recount_request',
      after: { lineIds: [lineId] },
    },
    tx,
  );
}

/** Marks the bin for a recount: on the running count of this bin, else in a new one that is open for counting. */
async function flagForRecount(
  tx: Prisma.TransactionClient,
  audit: AuditService,
  report: PickNotFoundReport,
  itemId: string,
  expected: Decimal,
  description: string,
): Promise<string> {
  const { tenantId, siteId, locationId, userId } = report;
  await lockSiteCounts(tx, { tenantId, siteId });
  const running = await tx.inventoryCountLine.findFirst({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: itemId,
      location_id: locationId,
      count: {
        status: {
          in: [
            InventoryCountStatus.OPEN,
            InventoryCountStatus.COUNTING,
            InventoryCountStatus.COMPLETED,
          ],
        },
      },
    },
    select: {
      id: true,
      count: { select: { id: true, status: true, count_number: true } },
    },
  });
  if (running) {
    if (running.count.status === InventoryCountStatus.COMPLETED) {
      await reopenCompletedCount(
        tx,
        audit,
        report,
        running.count.id,
        running.id,
      );
    }
    await tx.inventoryCountLine.updateMany({
      where: { tenant_id: tenantId, id: running.id },
      data: { recount_requested: true },
    });
    return running.count.count_number;
  }
  const now = new Date();
  const countNumber = await allocateInventoryCountNumber(tx, tenantId, now);
  const created = await tx.inventoryCount.create({
    data: {
      tenant_id: tenantId,
      site_id: siteId,
      count_number: countNumber,
      description,
      scope: InventoryCountScope.ITEM_LIST,
      item_ids: [itemId],
      effective_date: new Date(viennaIsoDay(now)),
      status: InventoryCountStatus.COUNTING,
      created_by_user_id: userId,
      opened_by_user_id: userId,
      opened_at: now,
    },
    select: { id: true },
  });
  await tx.inventoryCountLine.createMany({
    data: [
      {
        tenant_id: tenantId,
        count_id: created.id,
        site_id: siteId,
        catalog_item_id: itemId,
        location_id: locationId,
        expected_qty_snapshot: expected,
        recount_requested: true,
      },
    ],
  });
  return countNumber;
}

async function findOtherBins(
  tx: Prisma.TransactionClient,
  report: PickNotFoundReport,
  itemId: string,
): Promise<PickNotFoundResponseDto['otherBins']> {
  const { tenantId, siteId, locationId } = report;
  const stocks = await tx.inventoryStock.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: itemId,
      location_id: { not: locationId },
      location: { deletedAt: null, type: LocationType.bin },
    },
    select: {
      location_id: true,
      quantity_on_hand: true,
      quantity_reserved: true,
      location: {
        select: {
          code: true,
          name: true,
          parent: { select: { name: true } },
        },
      },
    },
  });
  return stocks
    .map((stock) => ({
      stock,
      free: stock.quantity_on_hand.sub(stock.quantity_reserved),
    }))
    .filter(({ free }) => free.gt(0))
    .sort((a, b) => b.free.cmp(a.free))
    .map(({ stock, free }) => ({
      id: stock.location_id,
      code: stock.location.code,
      name: stock.location.name,
      parentName: stock.location.parent?.name ?? null,
      available: free.toString(),
    }));
}

/**
 * "Nicht gefunden" (AUT-4108): the bin holds less than the system says. Stock is not corrected here (that needs
 * `stock.adjust`); the report frees the reservation, remembers the reason and flags the bin for a recount.
 */
export async function reportPickBinNotFound(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  audit: AuditService,
  report: PickNotFoundReport,
): Promise<PickNotFoundResponseDto> {
  const { tenantId, locationId, countedQuantity } = report;
  const line = await loadReportedLine(tx, report);
  assertStockQuantityValid({
    unit: line.unit,
    quantity: countedQuantity.toNumber(),
  });
  await lockRequisitionTask(tx, tenantId, line.taskId);
  await lockRequisitionLine(tx, tenantId, line.id);
  const found = await loadReportedStock(tx, report, line.itemId);
  await lockRequisitionStock(tx, tenantId, found.id);
  const stock = await loadReportedStock(tx, report, line.itemId);
  if (countedQuantity.gte(stock.quantity_on_hand)) {
    throw new UnprocessableEntityException({
      code: 'PICK_NOT_FOUND_NOTHING_MISSING',
      message: 'The bin holds no less than the counted quantity.',
    });
  }
  const released = await shrinkLineReservations(tx, atp, report, stock.id);
  const parent = stock.location.parent?.name;
  const bin = parent
    ? `${parent} · ${stock.location.name}`
    : stock.location.name;
  await tx.workshopTaskLineItem.updateMany({
    where: { tenant_id: tenantId, id: line.id },
    data: { pick_not_found_bin: bin },
  });
  if (released) {
    await tx.workshopTask.updateMany({
      where: { tenant_id: tenantId, id: line.taskId },
      data: { line_items_version: { increment: 1 } },
    });
  }
  const countNumber = await flagForRecount(
    tx,
    audit,
    report,
    line.itemId,
    stock.quantity_on_hand,
    `Nicht gefunden · ${line.orderNumber} · ${bin}`,
  );
  return {
    catalogItemId: line.itemId,
    locationId,
    expectedQuantity: stock.quantity_on_hand.toString(),
    countNumber,
    otherBins: await findOtherBins(tx, report, line.itemId),
  };
}
