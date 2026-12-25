import {
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { effectiveLineCostBearer } from '../invoices/invoice-split.helpers.js';
import { findBilledLineIds } from '../workshop/workshop-billed-line.guard.js';
import { assertNewLineNotBilled } from '../workshop/workshop-billed-lines.js';
import {
  planStandardFees,
  type PlanFee,
  type PlanLine,
  type StandardFeePlanResult,
} from './standard-fee.plan.js';
import {
  feeAtSite,
  readTriggers,
  STANDARD_FEE_ITEM_NO,
} from './standard-fee.types.js';

export type StandardFeeScope = {
  tenantId: string;
  siteId: string;
  orderId: string;
};

const CLOSED_STATUSES: ReadonlySet<WorkshopOrderStatus> = new Set([
  WorkshopOrderStatus.INVOICED,
  WorkshopOrderStatus.CANCELLED,
]);

const ORDER_SELECT = {
  status: true,
  purpose: true,
  site: { select: { legal_entity_id: true } },
  tasks: {
    orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      cost_bearer: true,
      line_items: {
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          type: true,
          quantity: true,
          cost_bearer: true,
          part_execution_status: true,
          catalog_item_id: true,
          catalog_item: { select: { revenue_group_id: true } },
          labor_operation_id: true,
          labor_operation: { select: { category_id: true } },
          labor_category_id: true,
          standard_fee_id: true,
          standard_fee_auto: true,
        },
      },
    },
  },
} satisfies Prisma.WorkshopOrderSelect;

type OrderRow = Prisma.WorkshopOrderGetPayload<{ select: typeof ORDER_SELECT }>;

function planLines(order: OrderRow): PlanLine[] {
  return order.tasks.flatMap((task) =>
    task.line_items.map((line) => ({
      id: line.id,
      taskId: task.id,
      type: line.type,
      quantity: line.quantity,
      catalogItemId: line.catalog_item_id,
      partRevenueGroupId: line.catalog_item?.revenue_group_id ?? null,
      laborOperationId: line.labor_operation_id,
      laborCategoryId:
        line.labor_category_id ?? line.labor_operation?.category_id ?? null,
      bearer: effectiveLineCostBearer(task, line),
      taskBearer: task.cost_bearer,
      cancelled:
        line.part_execution_status ===
        WorkshopPartLineExecutionStatus.CANCELLED,
      standardFeeId: line.standard_fee_id,
      standardFeeAuto: line.standard_fee_auto,
    })),
  );
}

async function loadFees(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
) {
  return tx.standardFee.findMany({
    where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
    orderBy: { name: 'asc' },
    include: { revenue_group: { select: { name: true } } },
  });
}

type FeeRow = Awaited<ReturnType<typeof loadFees>>[number];

async function addFeeLines(
  tx: Prisma.TransactionClient,
  scope: StandardFeeScope,
  fees: ReadonlyMap<string, FeeRow>,
  additions: StandardFeePlanResult['add'],
): Promise<string[]> {
  const changedTasks: string[] = [];
  for (const addition of additions) {
    try {
      await assertNewLineNotBilled(tx, scope.tenantId, addition.taskId);
    } catch {
      // The task's payer is already invoiced: no new line there.
      continue;
    }
    const fee = fees.get(addition.feeId)!;
    await tx.workshopTaskLineItem.create({
      data: {
        tenant_id: scope.tenantId,
        workshop_task_id: addition.taskId,
        type: WorkshopLineItemType.FEE,
        item_no: STANDARD_FEE_ITEM_NO,
        description: fee.name,
        quantity: addition.quantity,
        unit_price: feeAtSite(fee, scope.siteId).netPrice,
        tax_rate: fee.tax_rate,
        revenue_group_name: fee.revenue_group?.name ?? null,
        standard_fee_id: fee.id,
        standard_fee_auto: true,
        cost_bearer: addition.costBearer,
      },
    });
    changedTasks.push(addition.taskId);
  }
  return changedTasks;
}

async function applyPlan(
  tx: Prisma.TransactionClient,
  scope: StandardFeeScope,
  fees: ReadonlyMap<string, FeeRow>,
  plan: StandardFeePlanResult,
): Promise<void> {
  const { tenantId } = scope;
  if (plan.remove.length > 0) {
    await tx.workshopTaskLineItem.deleteMany({
      where: {
        tenant_id: tenantId,
        id: { in: plan.remove.map((entry) => entry.lineId) },
      },
    });
  }
  for (const entry of plan.resize) {
    await tx.workshopTaskLineItem.updateMany({
      where: { tenant_id: tenantId, id: entry.lineId },
      data: { quantity: entry.quantity },
    });
  }
  const added = await addFeeLines(tx, scope, fees, plan.add);
  const changed = new Set(
    [...plan.remove, ...plan.resize].map((entry) => entry.taskId).concat(added),
  );
  if (changed.size > 0) {
    // An editor holding the old list must reload instead of dropping the fee.
    await tx.workshopTask.updateMany({
      where: { tenant_id: tenantId, id: { in: [...changed] } },
      data: { line_items_version: { increment: 1 } },
    });
  }
}

export async function hasStandardFees(
  db: Pick<Prisma.TransactionClient, 'standardFee'>,
  tenantId: string,
): Promise<boolean> {
  return !!(await db.standardFee.findFirst({
    where: { tenant_id: tenantId },
    select: { id: true },
  }));
}

/** Brings the automatic fee lines of an order in step with its triggers. Call after a line write. */
export async function syncStandardFees(
  tx: Prisma.TransactionClient,
  scope: StandardFeeScope,
): Promise<void> {
  const { tenantId, siteId, orderId } = scope;
  // Most tenants have no fees: skip reading the order for them.
  if (!(await hasStandardFees(tx, tenantId))) return;
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: ORDER_SELECT,
  });
  if (
    !order?.site ||
    CLOSED_STATUSES.has(order.status) ||
    order.purpose === WorkshopOrderPurpose.STOCK_PREP
  ) {
    return;
  }
  const feeRows = await loadFees(tx, tenantId, order.site.legal_entity_id);
  if (feeRows.length === 0) return;
  const lines = planLines(order);
  const dismissals = await tx.standardFeeDismissal.findMany({
    where: { tenant_id: tenantId, workshop_order_id: orderId },
    select: { standard_fee_id: true },
  });
  const fees: PlanFee[] = feeRows.map((fee) => ({
    id: fee.id,
    chargeBasis: fee.charge_basis,
    triggers: readTriggers(fee.triggers),
    available: feeAtSite(fee, siteId).available,
  }));
  const plan = planStandardFees({
    fees,
    lines,
    dismissedFeeIds: new Set(dismissals.map((row) => row.standard_fee_id)),
    billedLineIds: await findBilledLineIds(
      tx,
      tenantId,
      lines.filter((line) => line.standardFeeAuto).map((line) => line.id),
    ),
  });
  await applyPlan(
    tx,
    scope,
    new Map(feeRows.map((fee) => [fee.id, fee])),
    plan,
  );
}

/** Remembers removed fee lines, so their fee is not added to the order again. */
export async function recordStandardFeeDismissals(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
  removedLines: Array<{ standard_fee_id?: string | null }>,
): Promise<void> {
  const feeIds = removedLines.flatMap((line) => line.standard_fee_id ?? []);
  if (feeIds.length === 0) return;
  const task = await tx.workshopTask.findFirst({
    where: { id: taskId, tenant_id: tenantId },
    select: { workshop_order_id: true },
  });
  if (!task) return;
  await tx.standardFeeDismissal.createMany({
    data: feeIds.map((standardFeeId) => ({
      tenant_id: tenantId,
      workshop_order_id: task.workshop_order_id,
      standard_fee_id: standardFeeId,
    })),
    skipDuplicates: true,
  });
}
