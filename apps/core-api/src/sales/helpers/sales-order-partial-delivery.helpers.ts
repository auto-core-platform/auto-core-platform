import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  DiscountType,
  LocationType,
  Prisma,
  SalesOrderStatus,
  type SalesOrderItem,
} from '@prisma/client';
import type { AuditService } from '../../audit/audit.service.js';
import { openDownPaymentWhere } from '../../invoices/down-payment-settlement.js';
import { lineNetBeforeGlobalDiscount } from '../../invoices/invoice-snapshot-v2.js';
import { openPickQuantity } from '../sales-order/sales-pick.helpers.js';
import { DOCUMENT_LINE_ORDER } from './document-line-order.js';
import {
  assertNotDelivered,
  orderIsCancelled,
} from './sales-order-cancel.helpers.js';
import {
  releaseOrderReservations,
  syncOrderReservations,
} from './sales-order-reservation.helpers.js';
import {
  orderAlreadyHasInvoice,
  salesOrderTotals,
} from './sales-order-invoice.helpers.js';
import {
  loadSalesAltteilContext,
  syncSalesCoreLines,
} from './sales-core-lines.js';
import { allocateSalesOrderNumber } from './sales-order-number.helpers.js';
import { writeSalesOrderTotalFromLines } from './sales-order-update.helpers.js';

import Decimal = Prisma.Decimal;

type SplitLine = Pick<
  SalesOrderItem,
  | 'quantity'
  | 'unit_price'
  | 'total'
  | 'line_discount_type'
  | 'line_discount_value'
>;

type LinePart = Omit<SplitLine, 'unit_price'>;

function linePart(
  line: SplitLine,
  quantity: Decimal,
  discountValue: Decimal | null,
  type = line.line_discount_type,
): LinePart {
  const lineDiscountType = discountValue?.gt(0) ? type : null;
  const lineDiscountValue = lineDiscountType ? discountValue : null;
  return {
    quantity,
    line_discount_type: lineDiscountType,
    line_discount_value: lineDiscountValue,
    total: lineNetBeforeGlobalDiscount({
      quantity,
      unitPrice: line.unit_price,
      lineDiscountType,
      lineDiscountValue,
    }).toDecimalPlaces(2),
  };
}

/** `part` with the flat discount that gives exactly `total`; null when that would need a surcharge. */
function partWithTotal(
  line: SplitLine,
  part: LinePart,
  total: Decimal,
): LinePart | null {
  const gross = part.quantity.mul(line.unit_price).toDecimalPlaces(2);
  if (total.gt(gross) || total.lt(0)) return null;
  return linePart(
    line,
    part.quantity,
    gross.sub(total),
    DiscountType.FLAT_AMOUNT,
  );
}

/**
 * Splits a line into the delivered and the missing quantity: same price, same percentage, a flat discount shared by
 * quantity. The two totals always add up to the line's total; where rounding would lose or gain a cent, one part
 * carries the difference as a flat discount.
 */
export function splitSalesOrderLine(
  line: SplitLine,
  deliveredQuantity: Decimal,
): { delivered: LinePart; missing: LinePart } {
  const missingQuantity = line.quantity.sub(deliveredQuantity);
  const value = line.line_discount_value;
  const flat = line.line_discount_type === DiscountType.FLAT_AMOUNT;
  const deliveredShare =
    flat && value
      ? value.mul(deliveredQuantity).div(line.quantity).toDecimalPlaces(2)
      : value;
  const missingShare =
    flat && value ? value.sub(deliveredShare ?? 0) : deliveredShare;
  const delivered = linePart(line, deliveredQuantity, deliveredShare);
  const missing = linePart(line, missingQuantity, missingShare);
  if (delivered.total.add(missing.total).equals(line.total)) {
    return { delivered, missing };
  }
  const adjusted = partWithTotal(
    line,
    missing,
    line.total.sub(delivered.total),
  );
  return adjusted
    ? { delivered, missing: adjusted }
    : {
        delivered:
          partWithTotal(line, delivered, line.total.sub(missing.total)) ??
          delivered,
        missing,
      };
}

type StockedLine = Pick<SalesOrderItem, 'id' | 'catalog_item_id' | 'quantity'>;

/**
 * How much of each line can be handed over now. A line keeps what was picked for it; the free stock of a part goes to
 * its lines in document order. Lines without a part (labor, free text) need no stock.
 */
export function deliverableQuantities(
  lines: readonly StockedLine[],
  pickedByLine: ReadonlyMap<string, Decimal>,
  freeByPart: ReadonlyMap<string, Decimal>,
): Map<string, Decimal> {
  const free = new Map(freeByPart);
  const result = new Map<string, Decimal>();
  for (const line of lines) {
    const part = line.catalog_item_id;
    if (!part) {
      result.set(line.id, line.quantity);
      continue;
    }
    const picked = Decimal.min(
      pickedByLine.get(line.id) ?? new Decimal(0),
      line.quantity,
    );
    const left = free.get(part) ?? new Decimal(0);
    const taken = Decimal.min(left, line.quantity.sub(picked));
    free.set(part, left.sub(taken));
    result.set(line.id, picked.add(taken));
  }
  return result;
}

interface OrderScope {
  tenantId: string;
  siteId: string;
  orderId: string;
}

/** The same bins the sale deduction takes from at issue. */
async function freeStockByPart(
  tx: Prisma.TransactionClient,
  { tenantId, siteId }: OrderScope,
  partIds: string[],
): Promise<Map<string, Decimal>> {
  const stocks = await tx.inventoryStock.findMany({
    where: {
      tenant_id: tenantId,
      catalog_item_id: { in: partIds },
      location: {
        tenant_id: tenantId,
        site_id: siteId,
        type: {
          notIn: [
            LocationType.staging_tote,
            LocationType.in_transit,
            LocationType.blocked,
          ],
        },
      },
    },
    select: {
      catalog_item_id: true,
      quantity_on_hand: true,
      quantity_reserved: true,
    },
  });
  const free = new Map<string, Decimal>();
  for (const stock of stocks) {
    const available = Decimal.max(
      stock.quantity_on_hand.sub(stock.quantity_reserved),
      0,
    );
    free.set(
      stock.catalog_item_id,
      (free.get(stock.catalog_item_id) ?? new Decimal(0)).add(available),
    );
  }
  return free;
}

/** Open picks per line, under the line locks a pick takes. */
async function pickedByLine(
  tx: Prisma.TransactionClient,
  { tenantId, orderId }: OrderScope,
): Promise<Map<string, Decimal>> {
  await tx.salesOrderItem.updateMany({
    where: { sales_order_id: orderId, tenant_id: tenantId },
    data: { updatedAt: new Date() },
  });
  const picks = await tx.salesOrderItemPick.findMany({
    where: {
      tenant_id: tenantId,
      sales_order_item: { sales_order_id: orderId },
    },
  });
  const totals = new Map<string, Decimal>();
  for (const pick of picks) {
    totals.set(
      pick.sales_order_item_id,
      (totals.get(pick.sales_order_item_id) ?? new Decimal(0)).add(
        openPickQuantity(pick),
      ),
    );
  }
  return totals;
}

/** The order as it stands under the caller's row lock; refuses what create-invoice refuses. */
async function loadSplittableOrder(
  tx: Prisma.TransactionClient,
  { tenantId, siteId, orderId }: OrderScope,
) {
  const order = await tx.salesOrder.findFirstOrThrow({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    include: {
      items: { orderBy: [...DOCUMENT_LINE_ORDER] },
      invoice: { select: { id: true } },
    },
  });
  assertNotDelivered(order.status);
  if (order.invoice) throw orderAlreadyHasInvoice(order.invoice.id);
  if (order.status === SalesOrderStatus.CANCELLED) throw orderIsCancelled();
  return order;
}

type SplittableOrder = Awaited<ReturnType<typeof loadSplittableOrder>>;

/** Down payments are deducted on this order's invoice, so that invoice has to cover them. */
async function assertDownPaymentsFit(
  tx: Prisma.TransactionClient,
  { tenantId, orderId }: OrderScope,
  deliveredTotal: () => Promise<Decimal>,
): Promise<void> {
  const open = await tx.invoiceDownPayment.findMany({
    where: openDownPaymentWhere(tenantId, { sales_order_id: orderId }),
    select: { invoice: { select: { total_gross: true } } },
  });
  if (open.length === 0) return;
  const paid = open.reduce(
    (sum, row) => sum.add(row.invoice.total_gross),
    new Decimal(0),
  );
  if (paid.gt(await deliveredTotal())) {
    throw new ConflictException({
      code: 'SALES_ORDER_PARTIAL_DOWN_PAYMENT',
      message: 'The down payments exceed what is in stock.',
    });
  }
}

/** The old-part VAT counts from the list price, as on the invoice. */
export async function withListPrices<
  T extends { catalog_item_id: string | null },
>(tx: Prisma.TransactionClient, tenantId: string, parts: T[]) {
  const articles = await tx.catalogItem.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: parts.flatMap((part) => part.catalog_item_id ?? []) },
    },
    select: { id: true, retail_price: true },
  });
  return parts.map((part) => ({
    ...part,
    catalog_item:
      articles.find((article) => article.id === part.catalog_item_id) ?? null,
  }));
}

/** What the invoice of the order as now stored comes to, linked lines and Altteil VAT included. */
async function storedOrderGross(
  tx: Prisma.TransactionClient,
  { tenantId, siteId, orderId }: OrderScope,
  parts: SalesOrderItem[],
): Promise<Decimal> {
  const order = await tx.salesOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: {
      site_id: true,
      customer: { select: { vat_flat_rate_farmer: true } },
      bill_to_customer: { select: { vat_flat_rate_farmer: true } },
      items: {
        where: { linked_line_id: { not: null } },
        orderBy: [...DOCUMENT_LINE_ORDER],
      },
    },
  });
  const listed = await withListPrices(tx, tenantId, parts);
  const lines = [...listed, ...(order?.items ?? [])];
  const altteil = order
    ? await loadSalesAltteilContext(tx, tenantId, { ...order, items: lines })
    : undefined;
  return salesOrderTotals(lines, null, altteil).totalGross;
}

/** The order's lines as they stay (delivered) and as they leave (missing). */
function splitOrderLines(
  items: SalesOrderItem[],
  deliverable: ReadonlyMap<string, Decimal>,
) {
  const delivered: SalesOrderItem[] = [];
  const missing: { source: SalesOrderItem; line: SalesOrderItem }[] = [];
  for (const item of items) {
    const quantity = deliverable.get(item.id) ?? item.quantity;
    if (quantity.gte(item.quantity)) {
      delivered.push(item);
    } else if (quantity.lte(0)) {
      missing.push({ source: item, line: item });
    } else {
      const split = splitSalesOrderLine(item, quantity);
      // AUT-4908: the returned old batteries count for the delivered units first.
      const returned = item.returned_core_quantity;
      const here = returned && Decimal.min(returned, quantity);
      delivered.push({
        ...item,
        ...split.delivered,
        ...(here ? { returned_core_quantity: here } : {}),
      });
      missing.push({
        source: item,
        line: {
          ...item,
          ...split.missing,
          ...(here ? { returned_core_quantity: returned.sub(here) } : {}),
        },
      });
    }
  }
  return { delivered, missing };
}

async function createFollowUpOrder(
  tx: Prisma.TransactionClient,
  { tenantId, siteId }: OrderScope,
  order: SplittableOrder,
  missing: SalesOrderItem[],
) {
  return tx.salesOrder.create({
    data: {
      tenant_id: tenantId,
      site_id: siteId,
      order_number: await allocateSalesOrderNumber(tx, tenantId),
      follow_up_of_id: order.id,
      customer_id: order.customer_id,
      bill_to_customer_id: order.bill_to_customer_id,
      vehicle_id: order.vehicle_id,
      notes: order.notes,
      payer_order_number: order.payer_order_number,
      show_parts_discount: order.show_parts_discount,
      status: SalesOrderStatus.CONFIRMED,
      total_amount: missing.reduce(
        (sum, line) => sum.add(line.total),
        new Decimal(0),
      ),
      items: {
        create: missing.map((line, position) => ({
          tenant_id: tenantId,
          catalog_item_id: line.catalog_item_id,
          replaces_item_no: line.replaces_item_no,
          replacement_list_price: line.replacement_list_price,
          is_labor: line.is_labor,
          description: line.description,
          quantity: line.quantity,
          unit_price: line.unit_price,
          total: line.total,
          tax_rate: line.tax_rate,
          position,
          line_discount_type: line.line_discount_type,
          line_discount_value: line.line_discount_value,
          price_source: line.price_source,
          price_group_code: line.price_group_code,
          price_rule_id: line.price_rule_id,
          price_rule_name: line.price_rule_name,
          priced_at: line.priced_at,
          line_kind: line.line_kind,
          core_charge_unit_net: line.core_charge_unit_net,
          core_charge_removed: line.core_charge_removed,
          deposit_unit_net: line.deposit_unit_net,
          returned_core_quantity: line.returned_core_quantity,
        })),
      },
    },
    include: { items: { orderBy: { position: 'asc' } } },
  });
}

/**
 * Supplier lines ordered for a missing quantity now wait for the follow-up order, so the goods receipt sets the part
 * aside for it. A line that stays partly on this order keeps what has already arrived.
 */
async function moveSupplyLinks(
  tx: Prisma.TransactionClient,
  { tenantId }: OrderScope,
  moved: { fromItemId: string; toItemId: string; whole: boolean },
  followUpId: string,
): Promise<void> {
  await tx.purchaseOrderItem.updateMany({
    where: {
      tenant_id: tenantId,
      sales_order_item_id: moved.fromItemId,
      ...(moved.whole
        ? {}
        : { quantity_received: { lt: tx.purchaseOrderItem.fields.quantity } }),
    },
    data: { sales_order_id: followUpId, sales_order_item_id: moved.toItemId },
  });
}

async function writeDeliveredLines(
  tx: Prisma.TransactionClient,
  { tenantId, orderId }: OrderScope,
  before: SalesOrderItem[],
  delivered: SalesOrderItem[],
): Promise<void> {
  const kept = new Map(delivered.map((line) => [line.id, line]));
  for (const item of before) {
    const line = kept.get(item.id);
    if (line === item) continue;
    const where = { id: item.id, tenant_id: tenantId, sales_order_id: orderId };
    if (!line) {
      await tx.salesOrderItem.deleteMany({ where });
      continue;
    }
    await tx.salesOrderItem.updateMany({
      where,
      data: {
        quantity: line.quantity,
        total: line.total,
        line_discount_type: line.line_discount_type,
        line_discount_value: line.line_discount_value,
        ...(line.returned_core_quantity
          ? { returned_core_quantity: line.returned_core_quantity }
          : {}),
      },
    });
  }
  // AUT-4908: the linked lines follow the parts that stayed.
  await syncSalesCoreLines(tx, { tenantId, orderId });
  await writeSalesOrderTotalFromLines(tx, { id: orderId, tenantId });
}

/**
 * AUT-3373: leaves on the order only what is in stock and moves the rest to a new linked order. Runs under the site
 * and order locks of the invoice creation, in its transaction. With nothing missing it changes nothing.
 */
export async function splitOffMissingQuantities(
  tx: Prisma.TransactionClient,
  params: OrderScope & { auditService: AuditService },
): Promise<void> {
  // AUT-3363: the order's own hold is free for its delivery, and no line may be removed while it holds stock.
  await releaseOrderReservations(tx, params.tenantId, params.orderId);
  await splitOrder(tx, params);
  // Only the delivered order holds again. The follow-up takes what is missing, so nothing is free for it; holding
  // for it here would take stock from the delivery, above all for a draft that only reserves with its invoice.
  await syncOrderReservations(tx, params);
}

async function splitOrder(
  tx: Prisma.TransactionClient,
  params: OrderScope & { auditService: AuditService },
): Promise<void> {
  const order = await loadSplittableOrder(tx, params);
  // AUT-4908: linked lines are derived again for both orders from the parts.
  const lines = order.items.filter((item) => item.linked_line_id == null);
  const partIds = lines.flatMap((item) => item.catalog_item_id ?? []);
  const picked = await pickedByLine(tx, params);
  const free = await freeStockByPart(tx, params, partIds);
  const { delivered, missing } = splitOrderLines(
    lines,
    deliverableQuantities(lines, picked, free),
  );
  if (missing.length === 0) return;
  // Labor or text alone is no delivery: at least one part has to leave the house.
  if (!delivered.some((line) => line.catalog_item_id)) {
    throw new UnprocessableEntityException({
      code: 'SALES_ORDER_NOTHING_IN_STOCK',
      message: 'Nothing on this order is in stock.',
    });
  }
  const followUp = await createFollowUpOrder(
    tx,
    params,
    order,
    missing.map(({ line }) => line),
  );
  const keptIds = new Set(delivered.map((line) => line.id));
  for (const [index, { source }] of missing.entries()) {
    await moveSupplyLinks(
      tx,
      params,
      {
        fromItemId: source.id,
        toItemId: followUp.items[index].id,
        whole: !keptIds.has(source.id),
      },
      followUp.id,
    );
  }
  await syncSalesCoreLines(tx, {
    tenantId: params.tenantId,
    orderId: followUp.id,
  });
  await writeSalesOrderTotalFromLines(tx, {
    id: followUp.id,
    tenantId: params.tenantId,
  });
  await writeDeliveredLines(tx, params, lines, delivered);
  // After the writes, so the linked lines count; a refusal rolls all of it back.
  await assertDownPaymentsFit(tx, params, () =>
    storedOrderGross(tx, params, delivered),
  );
  await params.auditService.recordTenantMutation(
    {
      entityType: 'SalesOrder',
      entityId: order.id,
      action: AuditLogAction.UPDATE,
      source: 'sales_order_partial_delivery',
      after: {
        follow_up_order_id: followUp.id,
        follow_up_order_number: followUp.order_number,
        moved_quantities: missing.map(({ source, line }) => ({
          description: source.description,
          ordered: source.quantity.toString(),
          moved: line.quantity.toString(),
        })),
      },
    },
    tx,
  );
}
