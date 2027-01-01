import {
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { clockedMs } from './clocked-duration.js';

const MS_PER_MINUTE = 60_000;

/** Clocked milliseconds per task; a running entry counts up to `now`. */
async function trackedMsByTask(
  db: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  now: Date,
): Promise<Map<string, number>> {
  const entries = await db.laborEntry.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task: { workshop_order_id: orderId },
    },
    select: { workshop_task_id: true, started_at: true, ended_at: true },
  });
  const byTask = new Map<string, number>();
  for (const entry of entries) {
    const ms = clockedMs(entry.started_at, entry.ended_at ?? now);
    byTask.set(
      entry.workshop_task_id,
      (byTask.get(entry.workshop_task_id) ?? 0) + ms,
    );
  }
  return byTask;
}

/** What the dialog offers for "bill time": the clocked time and the rate of a labor line on the order. */
export async function loadAbortTimeFacts(
  db: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<{ trackedMinutes: number; suggestedHourlyRate: number | null }> {
  const byTask = await trackedMsByTask(db, tenantId, orderId, new Date());
  const totalMs = [...byTask.values()].reduce((sum, ms) => sum + ms, 0);
  const line = await db.workshopTaskLineItem.findFirst({
    where: {
      tenant_id: tenantId,
      type: WorkshopLineItemType.LABOR,
      is_fixed_price: false,
      unit_price: { gt: 0 },
      workshop_task: { workshop_order_id: orderId },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { unit_price: true },
  });
  return {
    trackedMinutes: Math.round(totalMs / MS_PER_MINUTE),
    suggestedHourlyRate: line ? Number(line.unit_price) : null,
  };
}

/** Lines owed apart from the work: they stay billable. */
const NOT_OWED_APART: Prisma.WorkshopTaskLineItemWhereInput = {
  loaner_fee_bookings: { none: {} },
  loaner_charges: { none: {} },
  storage_fee_tyre_sets: { none: {} },
  warranty_claim_lines: { none: {} },
  vehicle_sale_lines: { none: {} },
};

/**
 * Replaces the planned labor and fee lines with one line per task for its clocked hours. Parts without a
 * catalog article have no execution status, so no release reaches them: they are cancelled here.
 * Returns the number of time lines written. Times must be closed first.
 */
export async function replaceLinesWithClockedTime(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    orderId: string;
    hourlyRate: number;
    label: string;
  },
): Promise<number> {
  const { tenantId, orderId, hourlyRate, label } = params;
  const byTask = await trackedMsByTask(tx, tenantId, orderId, new Date());
  await tx.workshopTaskLineItem.deleteMany({
    where: {
      ...NOT_OWED_APART,
      type: { in: [WorkshopLineItemType.LABOR, WorkshopLineItemType.FEE] },
      tenant_id: tenantId,
      workshop_task: { workshop_order_id: orderId },
    },
  });
  await tx.workshopTaskLineItem.updateMany({
    where: {
      ...NOT_OWED_APART,
      type: WorkshopLineItemType.PART,
      part_execution_status: null,
      tenant_id: tenantId,
      workshop_task: { workshop_order_id: orderId },
    },
    data: { part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED },
  });
  const tasks = await tx.workshopTask.findMany({
    where: { tenant_id: tenantId, workshop_order_id: orderId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, title: true },
  });
  let written = 0;
  for (const task of tasks) {
    const hours = new Prisma.Decimal(byTask.get(task.id) ?? 0)
      .div(3_600_000)
      .toDecimalPlaces(2);
    if (hours.lte(0)) continue;
    await tx.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: task.id,
        type: WorkshopLineItemType.LABOR,
        item_no: 'TIME',
        description: `${label}: ${task.title}`,
        quantity: hours,
        unit_price: hourlyRate,
        hourly_rate_snapshot: hourlyRate,
        actual_hours: hours,
        price_source: 'MANUAL',
      },
    });
    written += 1;
  }
  return written;
}
