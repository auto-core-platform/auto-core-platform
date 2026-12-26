import { ConflictException } from '@nestjs/common';
import { CostBearer, Prisma } from '@prisma/client';
import { loadPayerBook } from '../invoices/payer/third-party-payer.js';
import type { WorkshopExtraWorkIssuedLineDto } from './dto/resolve-workshop-extra-work.dto.js';
import { findBilledLineIds } from './workshop-billed-line.guard.js';
import { guardBilledLines } from './workshop-billed-lines.js';
import type { ExtraWorkState } from './workshop-estimate-extra-work.js';
import { planTask } from './workshop-extra-work-limit.js';
import {
  findLineReservationHistory,
  incrementTaskLineItemsVersion,
} from './workshop-task-line-items.helpers.js';

type Scope = {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
};

/**
 * AUT-4400: lines that limiting cannot remove or shrink because their parts are issued. An extra line can move to
 * another cost bearer; an approved line that grew cannot, the customer pays its approved part. Nor can a line
 * that is already billed (AUT-4050).
 */
export async function findIssuedBlockers(
  { tx, tenantId, siteId }: Scope,
  state: ExtraWorkState,
): Promise<WorkshopExtraWorkIssuedLineDto[]> {
  const lines = state.order.tasks.flatMap((task) => task.line_items);
  const history = await findLineReservationHistory(tx, tenantId, siteId, lines);
  const issued = new Map<string, Prisma.Decimal>();
  for (const row of history) {
    const id = row.workshop_task_line_item_id;
    issued.set(
      id,
      (issued.get(id) ?? new Prisma.Decimal(0)).add(row.quantity_consumed),
    );
  }
  const billed = await findBilledLineIds(tx, tenantId, [...issued.keys()]);
  return state.order.tasks.flatMap((task) => {
    const { removeIds, restores } = planTask(task, state);
    const restored = new Map(
      restores.map((row) => [row.line.id, row.data.quantity]),
    );
    return task.line_items.flatMap((line) => {
      const quantity = issued.get(line.id);
      if (!quantity?.gt(0)) return [];
      const extra = removeIds.has(line.id);
      const approved = restored.get(line.id);
      if (!extra && !approved?.lt(quantity)) return [];
      return [
        {
          line_id: line.id,
          task_id: task.id,
          description: line.description,
          movable: extra && !billed.has(line.id),
        },
      ];
    });
  });
}

/**
 * AUT-4400: goodwill is invoiced to a configured payer, and without one no draft of the order can be created. Throws
 * the code the draft would throw.
 */
export async function assertGoodwillPayer(
  { tx, tenantId, siteId }: Scope,
  orderId: string,
): Promise<void> {
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: {
      vehicle_id: true,
      vehicle: { select: { make_brand_id: true } },
    },
  });
  const book = await loadPayerBook(tx, {
    tenantId,
    siteId,
    vehicleId: order?.vehicle_id ?? null,
    brandId: order?.vehicle?.make_brand_id ?? null,
  });
  book.propose(CostBearer.GOODWILL);
}

export async function hasGoodwillPayer(
  scope: Scope,
  orderId: string,
): Promise<boolean> {
  try {
    await assertGoodwillPayer(scope, orderId);
    return true;
  } catch (error) {
    if (error instanceof ConflictException) return false;
    throw error;
  }
}

/**
 * AUT-4400: issued extra parts move off the customer. Only the cost bearer changes; quantity, reservations and
 * stock bookings stay. Returns the descriptions of the moved lines.
 */
export async function moveIssuedExtraLines(
  scope: Scope,
  state: ExtraWorkState,
  bearer: CostBearer,
): Promise<string[]> {
  const { tx, tenantId, siteId } = scope;
  const moved = (await findIssuedBlockers(scope, state)).filter(
    (line) => line.movable,
  );
  for (const taskId of new Set(moved.map((line) => line.task_id))) {
    const task = await tx.workshopTask.findFirst({
      where: { id: taskId, tenant_id: tenantId },
      select: { line_items_version: true },
    });
    await incrementTaskLineItemsVersion({
      tx,
      tenantId,
      siteId,
      taskId,
      expectedLineItemsVersion: task?.line_items_version ?? 0,
    });
    // AUT-4050: a moved line must not join an already invoiced cost bearer.
    await guardBilledLines(tx, tenantId, taskId, async () => {
      await tx.workshopTaskLineItem.updateMany({
        where: {
          tenant_id: tenantId,
          workshop_task_id: taskId,
          id: { in: moved.map((line) => line.line_id) },
        },
        data: { cost_bearer: bearer, customer_share_pct: null },
      });
    });
  }
  return moved.map((line) => line.description);
}
