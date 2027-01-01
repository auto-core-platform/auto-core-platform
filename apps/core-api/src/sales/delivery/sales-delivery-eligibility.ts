import {
  InvoiceLineKind,
  InvoiceTaxCase,
  InvoiceTaxMode,
  SalesOrderStatus,
  type Prisma,
} from '@prisma/client';
import { isCollectiveBillingEnabled } from '../../customer/collective-billing.flag.js';
import { openDownPaymentWhere } from '../../invoices/down-payment-settlement.js';
import { orderPayerRecordOf } from '../../invoices/payer/order-payer.js';
import { suggestTaxCase } from '../../invoices/tax-case/tax-case.js';
import { loadTaxCaseContext } from '../../invoices/tax-case/tax-case-context.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

const HANDOVER_STATUSES: ReadonlySet<SalesOrderStatus> = new Set([
  SalesOrderStatus.CONFIRMED,
  SalesOrderStatus.IN_PROGRESS,
  SalesOrderStatus.COMPLETED,
]);

const PAYER_SELECT = {
  is_walk_in: true,
  type: true,
  vat_id: true,
  address_country: true,
  vat_flat_rate_farmer: true,
} as const;

const ORDER_SELECT = {
  status: true,
  invoice_only: true,
  invoice: { select: { id: true } },
  loaner_fee_booking: { select: { id: true } },
  items: {
    where: { line_kind: InvoiceLineKind.PART_EXCHANGE, tax_rate: 19 },
    select: { id: true },
    take: 1,
  },
  _count: { select: { items: true } },
  // The global omit hides the setting, so it is selected by name.
  customer: { select: { ...PAYER_SELECT, counter_collective_billing: true } },
  bill_to_customer: { select: PAYER_SELECT },
  site: {
    select: { legal_entity: { select: { country_iso: true, vat_id: true } } },
  },
} as const satisfies Prisma.SalesOrderSelect;

type HandoverOrder = Prisma.SalesOrderGetPayload<{
  select: typeof ORDER_SELECT;
}>;

/** AUT-4908: the collective invoice has no Altteil VAT line, so such a DE order keeps the normal invoice. */
function needsAltteilVat(order: HandoverOrder): boolean {
  return (
    order.site?.legal_entity?.country_iso === 'DE' &&
    !orderPayerRecordOf(order).vat_flat_rate_farmer &&
    (order.items?.length ?? 0) > 0
  );
}

/** What the order itself says; the setting of the ordering customer decides, not the one of the payer. */
function allowsHandover(order: HandoverOrder): boolean {
  return (
    order.customer.counter_collective_billing &&
    HANDOVER_STATUSES.has(order.status) &&
    !order.invoice &&
    order._count.items > 0 &&
    !order.invoice_only &&
    !order.loaner_fee_booking &&
    !orderPayerRecordOf(order).is_walk_in &&
    !needsAltteilVat(order)
  );
}

/**
 * AUT-4530: may this order be handed over now and billed later with the collective invoice? The order page and the
 * handover ask the same question. Callers check the site access of the order.
 */
export async function isHandoverOffered(
  db: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<boolean> {
  if (!(await isCollectiveBillingEnabled(db, tenantId))) return false;
  // site-scope-exempt: the caller has read this order within the authorized sites (AUT-4530)
  const order = await db.salesOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId },
    select: ORDER_SELECT,
  });
  if (!order?.site || !allowsHandover(order)) return false;

  const downPayments = await db.invoiceDownPayment.count({
    where: openDownPaymentWhere(tenantId, { sales_order_id: orderId }),
  });
  if (downPayments > 0) return false;

  // Reverse charge, export and intra-community supply keep the normal invoice.
  const context = await loadTaxCaseContext(
    db,
    tenantId,
    {
      sales_order_id: orderId,
      workshop_order_id: null,
      vehicle_sale_id: null,
      tax_mode: InvoiceTaxMode.STANDARD,
      customer: orderPayerRecordOf(order),
    },
    order.site.legal_entity,
    new Date(),
  );
  return suggestTaxCase(context) === InvoiceTaxCase.DOMESTIC;
}
