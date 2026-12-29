import {
  CostBearer,
  LoanerBookingStatus,
  Prisma,
  WorkshopOrderStatus,
} from '@prisma/client';
import { isCostBearerBilled } from '../workshop/workshop-billed-lines.js';
import type { LoanerReturnCost } from './loaner-return-cost.helpers.js';
import { resolveLoanerFeeLineAmount } from './loaner-return-cost.helpers.js';

/** A new loan needs a running order. */
export const LOANER_ORDER_CLOSED_FOR_NEW_LOAN: readonly WorkshopOrderStatus[] =
  [
    WorkshopOrderStatus.COMPLETED,
    WorkshopOrderStatus.INVOICED,
    WorkshopOrderStatus.CANCELLED,
  ];

/** A car that is out or coming back can go on every order that can still be invoiced. */
export const LOANER_ORDER_CLOSED_FOR_BILLING: readonly WorkshopOrderStatus[] = [
  WorkshopOrderStatus.INVOICED,
  WorkshopOrderStatus.CANCELLED,
];

/**
 * A line added now would never be billed: the order, or its invoice for this bearer, is out.
 * Which invoices count is decided by the workshop's billed-line rule (AUT-4050).
 */
export async function isWorkshopOrderBilled(
  client: Prisma.TransactionClient,
  input: {
    tenantId: string;
    orderId: string;
    status: WorkshopOrderStatus;
    costBearer: CostBearer;
  },
): Promise<boolean> {
  if (input.status === WorkshopOrderStatus.INVOICED) return true;
  return isCostBearerBilled(client, input.tenantId, input.orderId, {
    cost_bearer: input.costBearer,
    customer_share_pct: loanerCustomerSharePct(input.costBearer),
  });
}

/** A loaner cost is borne whole: goodwill or warranty leaves nothing for the customer. */
export function loanerCustomerSharePct(
  costBearer: CostBearer,
): Prisma.Decimal | null {
  return costBearer === CostBearer.CUSTOMER ? null : new Prisma.Decimal(0);
}

/** What the return keeps of the cost; `lineItemId` is set when it went onto the workshop order. */
export function toLoanerFeeColumns(
  fee: { cost: LoanerReturnCost; feeCents: number; costBearer: CostBearer },
  lineItemId: string | undefined,
) {
  const amount = resolveLoanerFeeLineAmount(fee.cost, fee.feeCents);
  return {
    fee_quantity_days: amount.quantityDays,
    fee_unit_price_cents: amount.unitPriceCents,
    fee_cost_bearer: fee.costBearer,
    fee_line_item_id: lineItemId ?? null,
  };
}

/**
 * "Noch zu verrechnen": a returned loan with an amount that is neither waived, on a live workshop order
 * nor on an invoice. A removed order line, a cancelled order or a discarded draft brings it back.
 * `siteId` null reads every site of the tenant (the erasure of a customer).
 */
export function buildOpenLoanerFeeWhere(
  tenantId: string,
  siteId: string | null,
): Prisma.LoanerBookingWhereInput {
  return {
    tenant_id: tenantId,
    ...(siteId !== null && { loaner_vehicle: { site_id: siteId } }),
    status: LoanerBookingStatus.RETURNED,
    OR: [
      buildOpenRentalFeeWhere(),
      { charges: { some: buildOpenLoanerChargeWhere(tenantId) } },
    ],
  };
}

const notOnLiveOrder = {
  OR: [
    { fee_line_item_id: null },
    {
      fee_line_item: {
        workshop_task: {
          workshop_order: { status: WorkshopOrderStatus.CANCELLED },
        },
      },
    },
  ],
};

const notInvoiced = {
  OR: [
    { fee_sales_order_id: null },
    { fee_sales_order: { invoice: { is: null } } },
  ],
};

/** The days of a loan are still to be billed. */
export function buildOpenRentalFeeWhere(): Prisma.LoanerBookingWhereInput {
  return {
    fee_unit_price_cents: { gt: 0 },
    fee_waived_at: null,
    AND: [notOnLiveOrder, notInvoiced],
  };
}

/** A further charge (AUT-3993) is still to be billed. */
export function buildOpenLoanerChargeWhere(
  tenantId: string,
): Prisma.LoanerChargeWhereInput {
  return {
    tenant_id: tenantId,
    waived_at: null,
    AND: [notOnLiveOrder, notInvoiced],
  };
}
