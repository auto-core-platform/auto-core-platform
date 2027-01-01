import {
  InvoiceStatus,
  Prisma,
  SalesOrderStatus,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../../finance/receivables/invoice-balance.js';
import {
  OPEN_DELIVERY_LINE_SELECT,
  openTotals,
} from '../../sales/delivery/sales-delivery-open.js';
import { salesOrderTotals } from '../../sales/helpers/sales-order-invoice.helpers.js';
import {
  buildWorkshopEstimateLines,
  buildWorkshopEstimateTotals,
  collectEstimateSourceLines,
  type EstimatePricing,
} from '../../workshop/workshop-estimate-lines.helpers.js';
import { ORDER_LINES_SELECT } from '../../workshop/workshop-estimate-overrun-sync.js';
import { loadEstimatePricing } from '../../workshop/workshop-estimate-pricing.js';
import { ordersPaidByWhere } from '../../invoices/payer/order-payer.js';

const ISSUED_INVOICES: InvoiceStatus[] = [
  InvoiceStatus.ISSUED,
  InvoiceStatus.FINALIZED,
  InvoiceStatus.PAID,
];

/** A delivered order (AUT-4530) stays in the used amount until its invoice is issued. */
const CONFIRMED_SALES_ORDERS: SalesOrderStatus[] = [
  SalesOrderStatus.CONFIRMED,
  SalesOrderStatus.IN_PROGRESS,
  SalesOrderStatus.COMPLETED,
  SalesOrderStatus.DELIVERED,
];

/** A booked appointment (SCHEDULED) is not yet an order the customer owes money for. */
const CONFIRMED_WORKSHOP_ORDERS: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
  WorkshopOrderStatus.COMPLETED,
];

type Scope = {
  tenantId: string;
  payerId: string;
  /** The order the current step is about: it is shown as "this document", not as part of the used amount. */
  excludeSalesOrderId?: string;
  excludeWorkshopOrderId?: string;
};

/** Every invoice but this order's down payments; a null order id must not drop the other down payments. */
function notDownPaymentOf(workshopOrderId: string): Prisma.InvoiceWhereInput {
  return {
    OR: [
      { down_payment: { is: null } },
      { down_payment: { is: { workshop_order_id: null } } },
      { down_payment: { is: { workshop_order_id: { not: workshopOrderId } } } },
    ],
  };
}

async function openInvoices(
  db: Prisma.TransactionClient,
  { tenantId, payerId, excludeWorkshopOrderId }: Scope,
): Promise<Prisma.Decimal> {
  const invoices = await db.invoice.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: payerId,
      status: { in: ISSUED_INVOICES },
      // An unpaid down payment of the left-out order is part of that order's amount, not on top of it.
      ...(excludeWorkshopOrderId
        ? notDownPaymentOf(excludeWorkshopOrderId)
        : {}),
    },
    select: invoiceBalanceSelect(tenantId),
  });
  return invoices.reduce(
    (sum, invoice) => sum.plus(computeInvoiceBalance(invoice).outstanding),
    new Prisma.Decimal(0),
  );
}

async function openSalesOrders(
  db: Prisma.TransactionClient,
  { tenantId, payerId, excludeSalesOrderId }: Scope,
): Promise<Prisma.Decimal> {
  // site-scope-exempt: the credit limit counts the orders of every site (AUT-4520)
  const orders = await db.salesOrder.findMany({
    where: {
      tenant_id: tenantId,
      status: { in: CONFIRMED_SALES_ORDERS },
      ...(excludeSalesOrderId ? { id: { not: excludeSalesOrderId } } : {}),
      AND: [
        ordersPaidByWhere(payerId) as Prisma.SalesOrderWhereInput,
        {
          OR: [
            { invoice: { is: null } },
            { invoice: { is: { status: { notIn: ISSUED_INVOICES } } } },
          ],
        },
      ],
    },
    select: {
      status: true,
      items: true,
      loaner_fee_booking: { select: { fee_unit_price_cents: true } },
      delivery: { select: { lines: { select: OPEN_DELIVERY_LINE_SELECT } } },
    },
  });
  return orders.reduce(
    (sum, order) =>
      sum.plus(
        // Goods returned before billing are no longer owed (AUT-4534).
        order.status === SalesOrderStatus.DELIVERED && order.delivery
          ? openTotals(order.delivery.lines).gross
          : salesOrderTotals(
              order.items,
              order.loaner_fee_booking?.fee_unit_price_cents,
            ).totalGross,
      ),
    new Prisma.Decimal(0),
  );
}

/** Gross of the order lines the payer of the order is billed for: no internal or warranty work (AUT-4907). */
export function workshopCustomerGross(
  tasks: Parameters<typeof collectEstimateSourceLines>[0],
  pricing: EstimatePricing,
): Prisma.Decimal {
  const sources = collectEstimateSourceLines(tasks);
  if (sources.length === 0) return new Prisma.Decimal(0);
  return new Prisma.Decimal(
    buildWorkshopEstimateTotals(buildWorkshopEstimateLines(sources, pricing))
      .total_gross,
  );
}

async function openWorkshopOrders(
  db: Prisma.TransactionClient,
  { tenantId, payerId, excludeWorkshopOrderId }: Scope,
): Promise<Prisma.Decimal> {
  // site-scope-exempt: the credit limit counts the orders of every site (AUT-4520)
  const orders = await db.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
      status: { in: CONFIRMED_WORKSHOP_ORDERS },
      ...(excludeWorkshopOrderId
        ? { id: { not: excludeWorkshopOrderId } }
        : {}),
      // The payer counts, not the driver or owner of the car.
      ...ordersPaidByWhere(payerId),
      invoices: {
        none: { customer_id: payerId, status: { in: ISSUED_INVOICES } },
      },
    },
    select: { site_id: true, ...ORDER_LINES_SELECT },
  });
  const pricingBySite = new Map<string, EstimatePricing>();
  let total = new Prisma.Decimal(0);
  for (const order of orders) {
    if (!order.site_id) continue;
    const pricing =
      pricingBySite.get(order.site_id) ??
      (await loadEstimatePricing(db, tenantId, order.site_id));
    pricingBySite.set(order.site_id, pricing);
    total = total.plus(workshopCustomerGross(order.tasks, pricing));
  }
  return total;
}

/**
 * AUT-4520: the one place the used amount of a credit limit is calculated, gross and over all sites of the
 * company: open invoices plus confirmed or delivered orders not yet invoiced, of the payer.
 */
export async function loadCreditUsedAmount(
  db: Prisma.TransactionClient,
  scope: Scope,
): Promise<Prisma.Decimal> {
  const invoices = await openInvoices(db, scope);
  const salesOrders = await openSalesOrders(db, scope);
  const workshopOrders = await openWorkshopOrders(db, scope);
  return invoices.plus(salesOrders).plus(workshopOrders);
}
