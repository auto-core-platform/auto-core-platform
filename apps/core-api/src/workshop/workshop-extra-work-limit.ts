import { syncLinkedCoreLines } from './workshop-core-lines.js';
import { ConflictException } from '@nestjs/common';
import {
  CostBearer,
  DiscountType,
  Prisma,
  WorkshopLineItemType,
} from '@prisma/client';
import type { AtpService } from '../inventory/atp.service.js';
import { effectiveLineCostBearer } from '../invoices/invoice-split.helpers.js';
import { assertLinesNotBilled } from './workshop-billed-line.guard.js';
import {
  collectEstimateSourceLines,
  type WorkshopEstimateLine,
} from './workshop-estimate-lines.helpers.js';
import type { ExtraWorkState } from './workshop-estimate-extra-work.js';
import { syncLineReservationQuantity } from './workshop-line-reservation.helpers.js';
import {
  assertLineQuantityDemand,
  computePartItemExecutionStatus,
  fetchPartLineReservations,
  findLineReservationHistory,
  handleDeletedLineItems,
  incrementTaskLineItemsVersion,
  type DeleteLineItemsContext,
} from './workshop-task-line-items.helpers.js';
import {
  lockReservationRows,
  lockWorkshopRows,
} from './workshop-task.helpers.js';

type OrderTask = ExtraWorkState['order']['tasks'][number];
type OrderLine = OrderTask['line_items'][number];

/** AUT-4354: a removed or lowered discount also grows a line, so it is restored with the price. */
function discountToRestore(
  approved: WorkshopEstimateLine,
  current: WorkshopEstimateLine,
) {
  if (
    approved.discount_percent === current.discount_percent &&
    approved.discount_net === current.discount_net
  ) {
    return {};
  }
  const discount = approvedDiscount(approved);
  return {
    line_discount_type: discount?.type ?? null,
    line_discount_value: discount ? new Prisma.Decimal(discount.value) : null,
  };
}

/** The approved discount as it is stored on the order line: percent, else the net EUR amount (AUT-3889). */
function approvedDiscount(approved: WorkshopEstimateLine) {
  if (approved.discount_percent) {
    return { type: DiscountType.PERCENTAGE, value: approved.discount_percent };
  }
  return approved.discount_net
    ? { type: DiscountType.FLAT_AMOUNT, value: approved.discount_net }
    : null;
}

/** Approved values of a line that grew since (quantity, price or VAT rate), else null. */
function approvedValuesToRestore(
  line: OrderLine,
  approved: WorkshopEstimateLine,
  current: WorkshopEstimateLine | undefined,
) {
  if (!current || !new Prisma.Decimal(current.gross).gt(approved.gross)) {
    return null;
  }
  return {
    quantity: new Prisma.Decimal(approved.quantity),
    unit_price: new Prisma.Decimal(approved.unit_price),
    gross_unit_price:
      approved.gross_unit_price != null
        ? new Prisma.Decimal(approved.gross_unit_price)
        : null,
    ...discountToRestore(approved, current),
    // Only back down: an approval from before line rates may name a rate the country does not have.
    ...(new Prisma.Decimal(current.tax_rate).gt(approved.tax_rate)
      ? { tax_rate: new Prisma.Decimal(approved.tax_rate) }
      : {}),
  };
}

export function planTask(task: OrderTask, state: ExtraWorkState) {
  const approved = new Map(
    state.snapshot.lines.map((line) => [line.source_line_id, line]),
  );
  const current = new Map(
    state.currentLines.map((line) => [line.source_line_id, line]),
  );
  // Only lines the customer pays are on the estimate; warranty and internal work stays untouched.
  const billed = new Set(
    collectEstimateSourceLines([task]).map((line) => line.id),
  );
  const removeIds = new Set([...billed].filter((id) => !approved.has(id)));
  const restores = task.line_items.flatMap((line) => {
    const baseline = approved.get(line.id);
    if (
      !baseline ||
      !billed.has(line.id) ||
      effectiveLineCostBearer(task, line) !== CostBearer.CUSTOMER
    ) {
      return [];
    }
    const data = approvedValuesToRestore(line, baseline, current.get(line.id));
    return data ? [{ line, data }] : [];
  });
  return { removeIds, restores };
}

export type LimitContext = DeleteLineItemsContext & { atp: AtpService };

/** A restored part line keeps its reservation and execution status in step, as editing it by hand does. */
async function syncRestoredPartLine(
  ctx: LimitContext,
  line: OrderLine,
  newQuantity: Prisma.Decimal,
): Promise<void> {
  const { tx, tenantId, siteId, taskId, atp } = ctx;
  if (line.type !== WorkshopLineItemType.PART || !line.catalog_item_id) return;
  if (!line.quantity.eq(newQuantity)) {
    await syncLineReservationQuantity(tx, atp, lockReservationRows, {
      tenantId,
      siteId,
      line,
      newQuantity,
    });
  }
  const reservations = await fetchPartLineReservations(tx, tenantId, [line.id]);
  await tx.workshopTaskLineItem.updateMany({
    where: { id: line.id, tenant_id: tenantId, workshop_task_id: taskId },
    data: {
      part_execution_status: computePartItemExecutionStatus(
        newQuantity,
        reservations,
      ),
    },
  });
}

async function limitTask(
  ctx: LimitContext,
  task: OrderTask,
  state: ExtraWorkState,
): Promise<string[]> {
  const { tx, tenantId, siteId } = ctx;
  const { removeIds, restores } = planTask(task, state);
  if (removeIds.size === 0 && restores.length === 0) return [];

  const lines = task.line_items.filter(
    (line) => line.part_execution_status !== 'CANCELLED',
  );
  const kept = lines.filter((line) => !removeIds.has(line.id));
  await lockWorkshopRows({
    tx,
    tableName: 'workshop_task_line_items',
    tenantId,
    ids: lines.map((line) => line.id),
    siteId,
  });
  const history = await findLineReservationHistory(tx, tenantId, siteId, lines);
  await lockWorkshopRows({
    tx,
    tableName: 'parts_reservations',
    tenantId,
    ids: history.map((reservation) => reservation.id),
    siteId,
  });
  const restored = new Map(
    restores.map((row) => [row.line.id, row.data.quantity]),
  );
  await assertLinesNotBilled(
    tx,
    tenantId,
    lines
      .map((line) => line.id)
      .filter((id) => removeIds.has(id) || restored.has(id)),
  );
  // Staged or issued parts block the removal with the same codes as editing the line by hand.
  assertLineQuantityDemand(
    lines,
    {
      expectedLineItemsVersion: 0,
      items: kept.map((line) => ({
        id: line.id,
        qty: (restored.get(line.id) ?? line.quantity).toNumber(),
      })),
    } as Parameters<typeof assertLineQuantityDemand>[1],
    history,
  );

  const taskRow = await tx.workshopTask.findFirst({
    where: { id: task.id, tenant_id: tenantId },
    select: { line_items_version: true },
  });
  await incrementTaskLineItemsVersion({
    tx,
    tenantId,
    siteId,
    taskId: task.id,
    expectedLineItemsVersion: taskRow?.line_items_version ?? 0,
  });
  await handleDeletedLineItems(
    ctx,
    lines,
    kept.map((line) => line.id),
    history,
  );
  for (const row of restores) {
    await tx.workshopTaskLineItem.updateMany({
      where: {
        id: row.line.id,
        tenant_id: tenantId,
        workshop_task_id: task.id,
      },
      data: row.data,
    });
    await syncRestoredPartLine(ctx, row.line, row.data.quantity);
  }
  await syncLinkedCoreLines(tx, tenantId, task.id);
  return task.line_items
    .filter((line) => removeIds.has(line.id))
    .map((line) => line.description);
}

/**
 * AUT-3871 "Auf den freigegebenen Betrag begrenzen": lines the approval did not contain are removed, and approved lines
 * that grew go back to the approved quantity and price. Returns the removed descriptions.
 */
export async function limitOrderToApproved(
  ctx: Omit<LimitContext, 'taskId'>,
  state: ExtraWorkState,
): Promise<string[]> {
  const removed: string[] = [];
  for (const task of state.order.tasks) {
    removed.push(
      ...(await limitTask({ ...ctx, taskId: task.id }, task, state)),
    );
  }
  return removed;
}

export function assertWithinApproved(state: ExtraWorkState): void {
  if (new Prisma.Decimal(state.currentGross).gt(state.approvedGross)) {
    throw new ConflictException({
      code: 'WORKSHOP_ESTIMATE_LIMIT_NOT_POSSIBLE',
      message:
        'The order cannot be limited to the approved amount. Adjust the lines by hand or record the consent.',
    });
  }
}
