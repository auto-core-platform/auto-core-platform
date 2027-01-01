import { Prisma } from '@prisma/client';
import type { AtpService } from '../inventory/atp.service.js';
import type { InventoryValuationService } from '../inventory/inventory-valuation.service.js';
import type { LedgerService } from '../inventory/ledger.service.js';
import { assertStockQuantityValid } from '../inventory/stock-quantity-unit.js';
import {
  lockRequisitionLine,
  lockRequisitionReservations,
} from '../parts-requisition/parts-requisition-lifecycle.locking.js';
import { syncStandardFees } from '../standard-fee/standard-fee.sync.js';
import type { ReduceIssuedPartLineDto } from './dto/reduce-issued-part-line.dto.js';
import { guardBilledLines } from './workshop-billed-lines.js';
import { syncLinkedCoreLines } from './workshop-core-lines.js';
import {
  assertDiscountsWithinLines,
  keepFlatDiscountShare,
} from './workshop-line-discount.js';
import { syncLineReservationQuantity } from './workshop-line-reservation.helpers.js';
import { lockAllTasksOfOrder } from './workshop-order-tasks-lock.js';
import { changedDuringReturn } from './workshop-part-issue-errors.js';
import {
  allocateIssuedReturn,
  loadIssuedSlices,
  returnIssuedPartsToBins,
} from './workshop-part-issue-return.js';
import {
  writePartLineAudit,
  writePartReturnOrderAudit,
} from './workshop-part-line-audit.js';
import {
  loadOpenPartLine,
  type PartLineScope,
} from './workshop-part-line-open.js';
import {
  assertLineDemand,
  computePartItemExecutionStatus,
  findLineReservationHistory,
} from './workshop-task-line-items.helpers.js';
import { lockReservationRows } from './workshop-task.helpers.js';

const AUDIT_SOURCE = 'workshop-part-reduce-issued';

type ReduceIssuedParams = PartLineScope & {
  dto: ReduceIssuedPartLineDto;
  ledger: LedgerService;
  valuation: Pick<InventoryValuationService, 'resolveLastEk'>;
  atp: AtpService;
};

/** Locks the reservations of the line, then reads the issued ones. */
async function lockIssuedSlices(
  tx: Prisma.TransactionClient,
  { tenantId, siteId, lineItemId }: PartLineScope,
) {
  const where = { workshop_task_line_item_id: lineItemId };
  const reservations = await tx.partsReservation.findMany({
    where: { ...where, tenant_id: tenantId },
    select: { id: true },
  });
  await lockRequisitionReservations(
    tx,
    tenantId,
    reservations.map((reservation) => reservation.id),
  );
  return loadIssuedSlices(tx, { tenantId, siteId, where });
}

/**
 * Lowers a part line below its issued quantity and books the difference back into a bin (AUT-4827), also on a finished
 * order. The order status is never written. No unique key stops a second partial return: the row locks and the issued
 * quantity the user saw do.
 */
export async function reduceIssuedLineQuantity(
  tx: Prisma.TransactionClient,
  params: ReduceIssuedParams,
): Promise<{ id: string; quantity: number; returned: number }> {
  const { tenantId, siteId, orderId, taskId, lineItemId, dto } = params;
  const quantity = new Prisma.Decimal(dto.quantity);
  // Lock before reading. All tasks: the standard fees can write another one.
  await lockAllTasksOfOrder(tx, { tenantId, orderId });
  await lockRequisitionLine(tx, tenantId, lineItemId);
  const line = await loadOpenPartLine(tx, params);

  const slices = await lockIssuedSlices(tx, params);
  const issued = slices.reduce(
    (sum, slice) => sum.add(slice.quantity_consumed),
    new Prisma.Decimal(0),
  );
  if (!issued.equals(dto.issuedQuantity) || quantity.gte(issued)) {
    throw changedDuringReturn();
  }
  const returned = issued.sub(quantity);
  assertStockQuantityValid({
    unit: slices[0]?.workshop_task_line_item.catalog_item?.unit,
    quantity: returned,
  });

  await guardBilledLines(tx, tenantId, taskId, async () => {
    await returnIssuedPartsToBins(tx, {
      tenantId,
      siteId,
      ledger: params.ledger,
      valuation: params.valuation,
      returns: allocateIssuedReturn(slices, returned, dto.returnLocationId),
    });
    await writeLineQuantity(tx, params, quantity);
  });
  // Frees stock that is only reserved for the line.
  await syncLineReservationQuantity(tx, params.atp, lockReservationRows, {
    tenantId,
    siteId,
    line,
    newQuantity: quantity,
  });
  await assertDiscountsWithinLines(tx, tenantId, taskId);
  await syncStandardFees(tx, { tenantId, siteId, orderId });
  await writeAudits(tx, params, line, returned);
  return {
    id: line.id,
    quantity: quantity.toNumber(),
    returned: returned.toNumber(),
  };
}

/** Staged or ordered parts that do not fit the new quantity refuse here, which rolls the return back. */
async function writeLineQuantity(
  tx: Prisma.TransactionClient,
  { tenantId, siteId, taskId, lineItemId }: PartLineScope,
  quantity: Prisma.Decimal,
): Promise<void> {
  const history = await findLineReservationHistory(tx, tenantId, siteId, [
    { id: lineItemId },
  ]);
  assertLineDemand(lineItemId, quantity, history);
  await keepFlatDiscountShare(tx, tenantId, lineItemId, quantity);
  await tx.workshopTaskLineItem.updateMany({
    where: { tenant_id: tenantId, id: lineItemId },
    data: {
      quantity,
      part_execution_status: computePartItemExecutionStatus(quantity, history),
    },
  });
  await syncLinkedCoreLines(tx, tenantId, taskId);
  await tx.workshopTask.updateMany({
    where: { tenant_id: tenantId, id: taskId },
    data: { line_items_version: { increment: 1 } },
  });
}

async function writeAudits(
  tx: Prisma.TransactionClient,
  { tenantId, orderId, dto }: ReduceIssuedParams,
  line: Awaited<ReturnType<typeof loadOpenPartLine>>,
  returned: Prisma.Decimal,
): Promise<void> {
  const quantityBefore = line.quantity.toNumber();
  await writePartLineAudit(tx, {
    tenantId,
    lineId: line.id,
    label: line.description,
    source: AUDIT_SOURCE,
    before: { quantity: quantityBefore },
    after: {
      quantity: dto.quantity,
      returned: returned.toNumber(),
      return_location_id: dto.returnLocationId,
    },
  });
  await writePartReturnOrderAudit(tx, {
    tenantId,
    orderId,
    lineId: line.id,
    source: AUDIT_SOURCE,
    quantityBefore,
    quantityAfter: dto.quantity,
    returned: returned.toNumber(),
  });
}
