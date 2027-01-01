import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  InvoiceLineKind,
  InvoiceStatus,
  Prisma,
  SalesOrderStatus,
  type SalesOrderItem,
} from '@prisma/client';
import {
  loadCatalogRevenueGroups,
  loadDefaultRevenueGroups,
  revenueGroupColumns,
  type DefaultRevenueGroups,
  type RevenueGroupRef,
} from '../../finance/default-revenue-groups.helpers.js';
import { lockInvoiceSource } from '../../invoices/invoice-ownership.resolver.js';
import { assertWithinSmallAmountLimit } from '../../invoices/small-amount-invoice.js';
import {
  orderPayerOf,
  orderPayerRecordOf,
} from '../../invoices/payer/order-payer.js';
import { computeStandardInvoiceTotals } from '../../invoices/invoice-snapshot-v2.js';
import { lockSitesAndAssertActive } from '../../site/document-retarget.helpers.js';
import { DOCUMENT_LINE_ORDER } from './document-line-order.js';
import { buildInvoiceDueDate } from './invoice-line-items.helpers.js';
import { ensureSalesOrderInvoiceable } from './invoice-sales-order-transition.helpers.js';
import { syncOrderReservations } from './sales-order-reservation.helpers.js';
import {
  assertNotDelivered,
  orderIsCancelled,
} from './sales-order-cancel.helpers.js';
import { assertNotSalesQuote } from './sales-quote.helpers.js';
import { loanerFeeGrossUnitPrices } from './sales-order-loaner-fee.helpers.js';
import type { AltteilContext } from '../../invoices/core-lines.js';
import { resolveInvoiceTaxCountry } from './invoice-item-validation.helpers.js';
import {
  assertBatteryAnswered,
  loadSalesAltteilContext,
  salesAltteilLine,
} from './sales-core-lines.js';

export const SALES_ORDER_INVOICED_MEANWHILE_CODE =
  'SALES_ORDER_INVOICED_MEANWHILE';

export function orderAlreadyHasInvoice(invoiceId?: string) {
  return new BadRequestException({
    code: 'SALES_ORDER_HAS_INVOICE',
    message: 'Order already has an invoice',
    ...(invoiceId ? { invoiceId } : {}),
  });
}

export function orderHasNoItems() {
  return new UnprocessableEntityException({
    code: 'SALES_ORDER_NO_ITEMS',
    message: 'Order has no items',
  });
}

type TotalledItem = Parameters<typeof loanerFeeGrossUnitPrices>[0][number] &
  Pick<
    SalesOrderItem,
    | 'id'
    | 'quantity'
    | 'tax_rate'
    | 'line_discount_type'
    | 'line_discount_value'
  > & {
    line_kind?: InvoiceLineKind | null;
    /** Carries the list price where Altteil VAT is asked for. */
    catalog_item?: object | null;
  };

/** The totals the invoice of the order gets (shared snapshot-parity calculation). */
export function salesOrderTotals(
  items: TotalledItem[],
  loanerFeeCents: number | null | undefined,
  /** AUT-4908: set to include the DE Altteil VAT of the invoice; estimates and the order leave it out. */
  altteil?: AltteilContext,
) {
  return computeStandardInvoiceTotals(
    salesOrderBilledLines(items, loanerFeeCents, altteil),
  );
}

/** The lines of the order as the invoice bills them. */
export function salesOrderBilledLines(
  items: TotalledItem[],
  loanerFeeCents: number | null | undefined,
  altteil?: AltteilContext,
) {
  const grossPrices = loanerFeeGrossUnitPrices(items, loanerFeeCents);
  const lines = items.map((item, index) => ({
    id: item.id,
    quantity: item.quantity,
    unitPrice: item.unit_price,
    grossUnitPrice: grossPrices[index],
    taxRate: item.tax_rate,
    lineDiscountType: item.line_discount_type,
    lineDiscountValue: item.line_discount_value,
  }));
  const vatLines = items.flatMap((item) => {
    const vat = salesAltteilLine(item, altteil);
    return vat
      ? [
          {
            id: `altteil-${item.id}`,
            quantity: vat.quantity,
            unitPrice: vat.unit_price,
            taxRate: vat.tax_rate,
            lineDiscountType: null,
            lineDiscountValue: null,
            coreValueNet: vat.core_value_net,
          },
        ]
      : [];
  });
  return [...lines, ...vatLines];
}

/** Catalog group, else the default of the line's kind (labor, AUT-4369) or for manual lines. */
export function salesOrderLineRevenueGroup(
  item: Pick<SalesOrderItem, 'catalog_item_id' | 'is_labor'>,
  catalogGroups: ReadonlyMap<string, RevenueGroupRef>,
  defaults: DefaultRevenueGroups,
): RevenueGroupRef | undefined {
  if (item.catalog_item_id) {
    return catalogGroups.get(item.catalog_item_id) ?? defaults.manual;
  }
  return (item.is_labor ? defaults.labor : undefined) ?? defaults.manual;
}

/**
 * Holds the order row until the transaction ends, so "create invoice" and an
 * order change run one after the other; every statement after it sees what the
 * previous holder committed. It leaves `updatedAt`, the order version, as is.
 * Callers that need the site lock take it first (finalization's lock order).
 */
export async function lockSalesOrderRow(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteIds: readonly string[],
  salesOrderId: string,
): Promise<void> {
  await lockInvoiceSource(tx, tenantId, siteIds, {
    sales_order_id: salesOrderId,
    workshop_order_id: null,
    vehicle_sale_id: null,
  });
}

/**
 * For an order change that already holds the row lock: rejects it when an
 * invoice was created after the request had read the order.
 */
export async function assertNotInvoicedMeanwhile(
  tx: Prisma.TransactionClient,
  tenantId: string,
  salesOrderId: string,
): Promise<void> {
  const invoice = await tx.invoice.findFirst({
    where: { tenant_id: tenantId, sales_order_id: salesOrderId },
    select: { id: true },
  });
  if (invoice) {
    throw new ConflictException({
      code: SALES_ORDER_INVOICED_MEANWHILE_CODE,
      message:
        'An invoice was created for this sales order while it was being changed.',
    });
  }
}

/** Locks the order, reads it, and writes the draft invoice from exactly that state. */
export async function createDraftInvoiceFromOrder(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    orderId: string;
    /** AUT-4520: runs while the invoice still skips the handover step of the order. */
    assertCreditLimit: () => Promise<void>;
    /** AUT-3373: runs under the order lock before the lines are read, e.g. to split off what is missing. */
    prepareLines?: () => Promise<void>;
  },
) {
  const { tenantId, siteId, orderId } = params;
  // The invoice insert needs the site row, so the site is locked before the order.
  await lockSitesAndAssertActive(tx, tenantId, [siteId], 'FOR NO KEY UPDATE');
  await lockSalesOrderRow(tx, tenantId, [siteId], orderId);
  await params.prepareLines?.();

  const order = await tx.salesOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    include: {
      items: {
        orderBy: [...DOCUMENT_LINE_ORDER],
        include: {
          catalog_item: {
            select: { is_starter_battery: true, retail_price: true },
          },
        },
      },
      invoice: { select: { id: true } },
      loaner_fee_booking: { select: { fee_unit_price_cents: true } },
      customer: { select: { is_walk_in: true, vat_flat_rate_farmer: true } },
      bill_to_customer: {
        select: { is_walk_in: true, vat_flat_rate_farmer: true },
      },
    },
  });
  if (!order) {
    throw new NotFoundException('Sales order not found');
  }
  assertNotDelivered(order.status);
  if (order.invoice) {
    throw orderAlreadyHasInvoice(order.invoice.id);
  }
  if (order.status === SalesOrderStatus.CANCELLED) {
    throw orderIsCancelled();
  }
  assertNotSalesQuote(order.status);
  if (order.items.length === 0) {
    throw orderHasNoItems();
  }

  const site = await tx.site.findFirst({
    where: { id: siteId, tenant_id: tenantId },
    select: { id: true, legal_entity_id: true },
  });
  if (!site) {
    throw new NotFoundException('Sales order site not found');
  }

  // AUT-4908: no invoice while a DE starter battery has no answer to "old battery back?".
  if (order.items.some((item) => item.catalog_item?.is_starter_battery)) {
    assertBatteryAnswered(
      order.items,
      await resolveInvoiceTaxCountry(tx, tenantId, { site_id: siteId }),
    );
  }
  const altteil = await loadSalesAltteilContext(tx, tenantId, order);

  await ensureSalesOrderInvoiceable(tx, tenantId, siteId, orderId);
  // AUT-3363: a draft order gets confirmed here, so it starts to hold its stock.
  if (order.status === SalesOrderStatus.DRAFT) {
    await syncOrderReservations(tx, { tenantId, siteId, orderId });
  }
  if (order.status !== SalesOrderStatus.COMPLETED) {
    await params.assertCreditLimit();
  }

  // Revenue groups per line (AUT-2595).
  const defaultGroups = await loadDefaultRevenueGroups(tx, tenantId);
  const catalogGroups = await loadCatalogRevenueGroups(
    tx,
    tenantId,
    order.items.map((item) => item.catalog_item_id),
  );
  const grossPrices = loanerFeeGrossUnitPrices(
    order.items,
    order.loaner_fee_booking?.fee_unit_price_cents,
  );
  // AUT-4908: invoice lines link among themselves, so a linked-to order line needs its invoice id up front.
  const linkedTo = new Set(order.items.map((item) => item.linked_line_id));
  const invoiceIds = new Map(
    order.items
      .filter((item) => linkedTo.has(item.id) || altteil)
      .map((item) => [item.id, randomUUID()]),
  );
  const orderLines = order.items.map((item, index) => ({
    ...(invoiceIds.has(item.id) ? { id: invoiceIds.get(item.id) } : {}),
    ...(item.line_kind ? { line_kind: item.line_kind } : {}),
    // AUT-4908: a draft save reads the core answers from the order line again.
    ...(item.linked_line_id
      ? { linked_line_id: invoiceIds.get(item.linked_line_id) }
      : { sales_order_item_id: item.id }),
    tenant_id: tenantId,
    catalog_item_id: item.catalog_item_id,
    description: item.description,
    quantity: item.quantity,
    unit_price: item.unit_price,
    gross_unit_price: grossPrices[index],
    tax_rate: item.tax_rate,
    line_discount_type: item.line_discount_type,
    line_discount_value: item.line_discount_value,
    price_source: item.price_source,
    price_group_code: item.price_group_code,
    price_rule_id: item.price_rule_id,
    price_rule_name: item.price_rule_name,
    priced_at: item.priced_at,
    // Invoice lines keep the list value; the discount is carried in the line discount fields.
    line_total: item.quantity.mul(item.unit_price),
    ...revenueGroupColumns(
      salesOrderLineRevenueGroup(item, catalogGroups, defaultGroups),
    ),
    position: index,
  }));
  const items = order.items
    .flatMap((item, index) => {
      const vat = salesAltteilLine(item, altteil);
      if (!vat) return [orderLines[index]];
      return [
        orderLines[index],
        {
          tenant_id: tenantId,
          line_kind: vat.line_kind,
          linked_line_id: invoiceIds.get(item.id),
          description: vat.description,
          quantity: vat.quantity,
          unit_price: vat.unit_price,
          tax_rate: vat.tax_rate,
          core_value_net: vat.core_value_net,
          line_total: vat.unit_price,
          ...revenueGroupColumns(
            salesOrderLineRevenueGroup(item, catalogGroups, defaultGroups),
          ),
        },
      ];
    })
    // display order; legacy rows all carry position 0
    .map((line, position) => ({ ...line, position }));

  const { totalNet, totalTax, totalGross } = salesOrderTotals(
    order.items,
    order.loaner_fee_booking?.fee_unit_price_cents,
    altteil,
  );

  // AUT-3368: refused before a draft exists, so the order still takes a customer with name and address.
  // A stored recipient has name and address of their own, so only the payer decides.
  if (orderPayerRecordOf(order)?.is_walk_in) {
    const seller = await tx.legalEntity.findFirstOrThrow({
      where: { id: site.legal_entity_id, tenant_id: tenantId },
      select: { country_iso: true, small_amount_invoice_limit: true },
    });
    assertWithinSmallAmountLimit(seller, totalGross);
  }

  return tx.invoice.create({
    data: {
      tenant_id: tenantId,
      // AUT-3337: the stored recipient pays; payment terms and block follow the invoice customer.
      customer_id: orderPayerOf(order).customerId,
      vehicle_id: order.vehicle_id,
      sales_order_id: order.id,
      show_parts_discount: order.show_parts_discount,
      site_id: site.id,
      legal_entity_id: site.legal_entity_id,
      currency: 'EUR',
      status: InvoiceStatus.DRAFT,
      due_date: buildInvoiceDueDate(),
      total_net: totalNet,
      total_tax: totalTax,
      total_gross: totalGross,
      items: { create: items },
    },
  });
}
