import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import type { AtpService } from '../inventory/atp.service.js';
import { isWholeNumberUnit } from '../inventory/stock-quantity-unit.js';
import { findLineReservations } from '../parts-requisition/parts-requisition-lifecycle.queries.js';
import { lineAllocationRoom } from '../parts-requisition/parts-requisition-lifecycle.validation.js';
import {
  lockSingleTenantTableRow,
  lockWorkshopTasks,
} from '../purchase/purchase-lock.helpers.js';
import type { TransferJobReservation } from './stock-transfer-serializer.js';

import Decimal = Prisma.Decimal;

export interface ReceiveJob {
  workshopOrderId: string;
  workshopOrderNumber: string;
  siteId: string;
  skipped: TransferJobReservation['skipped'];
}

export interface ReceivedMovement {
  catalogItemId: string;
  quantity: Prisma.Decimal | number | string;
  locationId: string;
}

const SKIPPED_BY_STATUS: Partial<
  Record<WorkshopOrderStatus, 'CANCELLED' | 'INVOICED'>
> = {
  [WorkshopOrderStatus.CANCELLED]: 'CANCELLED',
  [WorkshopOrderStatus.INVOICED]: 'INVOICED',
};

/**
 * AUT-3546: locks the workshop order the transfer is for (order, then its tasks) before stock rows are touched, so
 * pick, manual reserve, cancel and billing cannot interleave. Null when the transfer has no order at this site.
 */
export async function lockJobForReceive(
  tx: Prisma.TransactionClient,
  tenantId: string,
  transfer: { workshop_order_id: string | null; to_site_id: string },
): Promise<ReceiveJob | null> {
  const workshopOrderId = transfer.workshop_order_id;
  if (!workshopOrderId) return null;
  await lockSingleTenantTableRow(
    tx,
    'workshop_orders',
    tenantId,
    workshopOrderId,
  );
  const order = await tx.workshopOrder.findFirst({
    where: {
      id: workshopOrderId,
      tenant_id: tenantId,
      site_id: transfer.to_site_id,
    },
    select: {
      order_number: true,
      status: true,
      tasks: { where: { tenant_id: tenantId }, select: { id: true } },
    },
  });
  if (!order) return null;
  await lockWorkshopTasks(
    tx,
    tenantId,
    order.tasks.map((task) => task.id),
  );
  return {
    workshopOrderId,
    workshopOrderNumber: order.order_number,
    siteId: transfer.to_site_id,
    skipped: SKIPPED_BY_STATUS[order.status] ?? null,
  };
}

/** Free quantity of the article in one bin; the reservation never takes more than that. */
async function findBinStock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  movement: ReceivedMovement,
) {
  const stock = await tx.inventoryStock.findFirst({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: movement.catalogItemId,
      location_id: movement.locationId,
    },
    select: {
      id: true,
      quantity_on_hand: true,
      quantity_reserved: true,
      catalog_item: { select: { unit: true } },
    },
  });
  return stock
    ? {
        id: stock.id,
        free: stock.quantity_on_hand.sub(stock.quantity_reserved),
        wholeUnits: isWholeNumberUnit(stock.catalog_item.unit),
      }
    : null;
}

async function reserveMovement(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  tenantId: string,
  job: ReceiveJob,
  movement: ReceivedMovement,
  taskIds: Set<string>,
): Promise<Decimal> {
  const lines = await tx.workshopTaskLineItem.findMany({
    where: {
      tenant_id: tenantId,
      type: WorkshopLineItemType.PART,
      catalog_item_id: movement.catalogItemId,
      part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      workshop_task: {
        tenant_id: tenantId,
        workshop_order_id: job.workshopOrderId,
      },
    },
    select: { id: true, quantity: true, workshop_task_id: true },
    orderBy: { id: 'asc' },
  });
  let reserved = new Decimal(0);
  for (const line of lines) {
    const stock = await findBinStock(tx, tenantId, job.siteId, movement);
    if (!stock) break;
    const open = Decimal.min(
      new Decimal(movement.quantity).sub(reserved),
      lineAllocationRoom(
        line.quantity,
        await findLineReservations(tx, tenantId, line.id),
      ),
      stock.free,
    );
    // A fraction of a piece stays free: the reservation must never block the receipt.
    const quantity = stock.wholeUnits ? open.floor() : open;
    if (quantity.lte(0)) continue;
    await atp.reserveOnHand(
      { stockId: stock.id, quantity, siteId: job.siteId },
      tx,
    );
    await tx.partsReservation.create({
      data: {
        tenant_id: tenantId,
        workshop_task_line_item_id: line.id,
        quantity,
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
        location_id: movement.locationId,
      },
    });
    reserved = reserved.add(quantity);
    taskIds.add(line.workshop_task_id);
  }
  return reserved;
}

/**
 * AUT-3546: reserves what was just received for the order's open part lines, at most up to what they still miss.
 * The rest of the received quantity stays free. A cancelled or invoiced order gets nothing and the result says so.
 */
export async function reserveReceivedForJob(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  tenantId: string,
  job: ReceiveJob | null,
  movements: ReceivedMovement[],
): Promise<TransferJobReservation | null> {
  if (!job) return null;
  const { workshopOrderId, workshopOrderNumber, skipped } = job;
  let total = new Decimal(0);
  if (!skipped) {
    const taskIds = new Set<string>();
    for (const movement of movements) {
      total = total.add(
        await reserveMovement(tx, atp, tenantId, job, movement, taskIds),
      );
    }
    if (taskIds.size > 0) {
      await tx.workshopTask.updateMany({
        where: { id: { in: [...taskIds] }, tenant_id: tenantId },
        data: { line_items_version: { increment: 1 } },
      });
    }
  }
  return {
    workshopOrderId,
    workshopOrderNumber,
    reservedQty: total.toString(),
    skipped,
  };
}
