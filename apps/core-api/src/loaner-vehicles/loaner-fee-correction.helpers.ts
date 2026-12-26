import { CostBearer, type Prisma, SalesOrderStatus } from '@prisma/client';
import { findBilledLineIds } from '../workshop/workshop-billed-line.guard.js';
import { resolveLoanerFeeQuantityDays } from '../workshop/workshop-loaner-fee.helpers.js';
import { isWorkshopOrderBilled } from './loaner-fee.helpers.js';

/** UPDATED: the open cost follows the new days. BILLED / MANUAL: nothing changes, the difference is shown. */
export type LoanerFeeCorrection = {
  outcome: 'UPDATED' | 'BILLED' | 'MANUAL';
  oldDays: number;
  newDays: number;
  oldCents: number;
  /** Null when there is no daily rate to calculate a new price from. */
  newCents: number | null;
};

export type LoanerFeeBooking = {
  id: string;
  loaner_vehicle_id: string;
  fee_quantity_days: number | null;
  fee_unit_price_cents: number | null;
  fee_cost_bearer: CostBearer | null;
  fee_line_item_id: string | null;
  fee_sales_order_id: string | null;
  fee_waived_at: Date | null;
};

type Period = { from: Date; to: Date };

const newPriceCents = (newDays: number, unitCents: number | null) =>
  unitCents ? newDays * unitCents : null;

const days = (period: Period) =>
  resolveLoanerFeeQuantityDays(
    period.from.toISOString(),
    period.to.toISOString(),
  );

async function findFeeLine(
  tx: Prisma.TransactionClient,
  tenantId: string,
  lineItemId: string | null,
) {
  if (!lineItemId) return null;
  return tx.workshopTaskLineItem.findFirst({
    where: { tenant_id: tenantId, id: lineItemId },
    select: {
      id: true,
      quantity: true,
      workshop_task_id: true,
      workshop_task: {
        select: { workshop_order: { select: { id: true, status: true } } },
      },
    },
  });
}

/** On a sales order (invoice draft or invoice) or on a workshop order that is billed for this bearer. */
async function isLoanerFeeBilled(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  booking: LoanerFeeBooking,
  line: Awaited<ReturnType<typeof findFeeLine>>,
): Promise<boolean> {
  if (booking.fee_sales_order_id) {
    const salesOrder = await tx.salesOrder.findFirst({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        id: booking.fee_sales_order_id,
      },
      select: { status: true },
    });
    if (salesOrder && salesOrder.status !== SalesOrderStatus.CANCELLED) {
      return true;
    }
  }
  if (!line) return false;
  // A line on an issued invoice stays billed, also after the order was reopened for more work.
  const billedLines = await findBilledLineIds(tx, tenantId, [line.id]);
  if (billedLines.has(line.id)) return true;
  const order = line.workshop_task.workshop_order;
  return isWorkshopOrderBilled(tx, {
    tenantId,
    orderId: order.id,
    status: order.status,
    costBearer: booking.fee_cost_bearer ?? CostBearer.CUSTOMER,
  });
}

/**
 * Days and price after the times of a return were corrected. Only an open cost that is still the
 * calculated one (days x daily rate) is changed; no invoice is ever touched.
 */
export async function applyLoanerFeeCorrection(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    booking: LoanerFeeBooking;
    before: Period;
    after: Period;
  },
): Promise<LoanerFeeCorrection | undefined> {
  const { tenantId, booking } = params;
  const oldDays = days(params.before);
  const newDays = days(params.after);
  const unit = booking.fee_unit_price_cents;
  const quantity = booking.fee_quantity_days;
  if (oldDays === newDays || !unit || !quantity || booking.fee_waived_at) {
    return undefined;
  }
  const vehicle = await tx.loanerVehicle.findFirst({
    where: {
      tenant_id: tenantId,
      site_id: params.siteId,
      id: booking.loaner_vehicle_id,
    },
    select: { daily_rate_cents: true },
  });
  const rate = vehicle?.daily_rate_cents ?? null;
  const line = await findFeeLine(tx, tenantId, booking.fee_line_item_id);
  // A typed amount is one line of quantity 1; with one day only the rate tells the two apart.
  const calculated =
    quantity === oldDays &&
    (oldDays > 1 || unit === rate) &&
    (!line || Number(line.quantity) === quantity);
  const amounts = {
    oldDays,
    newDays,
    oldCents: quantity * unit,
    newCents: newPriceCents(newDays, calculated ? unit : rate),
  };
  if (await isLoanerFeeBilled(tx, tenantId, params.siteId, booking, line)) {
    return { outcome: 'BILLED', ...amounts };
  }
  if (!calculated) return { outcome: 'MANUAL', ...amounts };
  await tx.loanerBooking.updateMany({
    where: { tenant_id: tenantId, id: booking.id },
    data: { fee_quantity_days: newDays },
  });
  if (line) {
    // Before the line, as every line writer: an older editor must get the conflict, not restore the old days.
    await tx.workshopTask.updateMany({
      where: { id: line.workshop_task_id, tenant_id: tenantId },
      data: { line_items_version: { increment: 1 } },
    });
    await tx.workshopTaskLineItem.updateMany({
      where: { tenant_id: tenantId, id: line.id },
      data: { quantity: newDays },
    });
  }
  return { outcome: 'UPDATED', ...amounts };
}
