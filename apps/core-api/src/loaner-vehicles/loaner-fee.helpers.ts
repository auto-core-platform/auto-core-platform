import {
  CostBearer,
  InvoiceStatus,
  LoanerBookingStatus,
  Prisma,
  WorkshopOrderStatus,
} from '@prisma/client';
import { invoicesOfCurrentRound } from '../invoices/invoice-billing-rounds.helpers.js';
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
 * Invoices of earlier billing rounds and fully credited ones do not count: a reopened order takes new lines.
 */
export async function isWorkshopOrderBilled(
  client: Pick<Prisma.TransactionClient, 'invoice'>,
  input: {
    tenantId: string;
    orderId: string;
    status: WorkshopOrderStatus;
    billingRound: number;
    costBearer: CostBearer;
  },
): Promise<boolean> {
  if (input.status === WorkshopOrderStatus.INVOICED) return true;
  const issued = await client.invoice.findMany({
    where: {
      tenant_id: input.tenantId,
      workshop_order_id: input.orderId,
      cost_bearer: input.costBearer,
      status: { not: InvoiceStatus.DRAFT },
    },
    select: { billing_round: true, fully_credited_at: true },
  });
  return (
    invoicesOfCurrentRound({
      billing_round: input.billingRound,
      invoices: issued,
    }).length > 0
  );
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
 */
export function buildOpenLoanerFeeWhere(
  tenantId: string,
  siteId: string,
): Prisma.LoanerBookingWhereInput {
  return {
    tenant_id: tenantId,
    loaner_vehicle: { site_id: siteId },
    status: LoanerBookingStatus.RETURNED,
    fee_unit_price_cents: { gt: 0 },
    fee_waived_at: null,
    AND: [
      {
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
      },
      {
        OR: [
          { fee_sales_order_id: null },
          { fee_sales_order: { invoice: { is: null } } },
        ],
      },
    ],
  };
}
