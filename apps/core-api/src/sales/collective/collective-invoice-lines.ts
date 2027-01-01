import { randomUUID } from 'node:crypto';
import { DiscountType, Prisma } from '@prisma/client';
import type {
  CollectiveInvoiceDelivery,
  CollectiveInvoiceInput,
  CollectiveInvoiceLine,
} from '../../invoices/collective/collective-invoice.types.js';
import { roundedLineNet } from '../../invoices/line-net.js';
import type {
  CollectivePart,
  CollectiveSource,
  OpenDelivery,
  OpenDeliveryLine,
} from './collective-invoice-source.js';

import Decimal = Prisma.Decimal;

type DiscountShare = Pick<
  CollectiveInvoiceLine,
  'discountType' | 'discountValue'
>;

/**
 * The discount as the invoice prints it for the open quantity. The frozen net decides; after a partial return only the
 * share of a flat discount that belongs to the open pieces is left.
 */
export function discountShare(
  line: Pick<
    OpenDeliveryLine,
    | 'unit_price'
    | 'line_discount_type'
    | 'line_discount_value'
    | 'openQuantity'
    | 'openNet'
  >,
): DiscountShare {
  const { line_discount_type: type, line_discount_value: value } = line;
  if (type === null || value === null) {
    return { discountType: null, discountValue: null };
  }
  const priced = { quantity: line.openQuantity, unit_price: line.unit_price };
  const unchanged = roundedLineNet({
    ...priced,
    line_discount_type: type,
    line_discount_value: value,
  }).eq(line.openNet);
  if (type === DiscountType.PERCENTAGE || unchanged) {
    return { discountType: type, discountValue: value };
  }
  return {
    discountType: type,
    discountValue: Decimal.max(0, roundedLineNet(priced).sub(line.openNet)),
  };
}

function toLine(
  delivery: OpenDelivery,
  line: OpenDeliveryLine,
): CollectiveInvoiceLine {
  return {
    itemId: randomUUID(),
    deliveryId: delivery.id,
    deliveryLineId: line.id,
    catalogItemId: line.catalog_item_id,
    description: line.description,
    partNumber: line.part_number,
    // The quantity of a labour line is hours; its handover froze no unit.
    unit: line.unit ?? (line.is_labor ? 'h' : null),
    quantity: line.openQuantity,
    unitPrice: line.unit_price,
    ...discountShare(line),
    net: line.openNet,
    taxRate: line.tax_rate,
    revenueGroupId: line.revenue_group_id,
    revenueGroupName: line.revenue_group_name,
  };
}

function toDelivery(
  delivery: OpenDelivery,
  recipientId: string,
): CollectiveInvoiceDelivery {
  const { customer } = delivery;
  return {
    id: delivery.id,
    number: delivery.delivery_number,
    // A date column is midnight UTC of its calendar day.
    date: delivery.delivery_date.toISOString().slice(0, 10),
    salesOrderId: delivery.sales_order_id,
    orderNumber: delivery.sales_order.order_number,
    ...(delivery.sales_order.payer_order_number
      ? { customerOrderNumber: delivery.sales_order.payer_order_number }
      : {}),
    orderingCustomer:
      customer.id === recipientId
        ? null
        : {
            type: customer.type,
            company_name: customer.company_name,
            first_name: customer.first_name,
            last_name: customer.last_name,
          },
  };
}

/** AUT-4908: core lines keep their kind (own account, refund as Altteilrückgabe) and their part. */
function toLines(part: CollectivePart): CollectiveInvoiceLine[] {
  const rows = part.deliveries.flatMap((delivery) =>
    delivery.lines.map((line) => ({
      source: line,
      line: toLine(delivery, line),
    })),
  );
  const itemIds = new Map(
    rows.map(({ source, line }) => [source.sales_order_item_id, line.itemId]),
  );
  return rows.map(({ source, line }) => {
    const { line_kind: kind, linked_line_id: parent } =
      source.sales_order_item ?? {};
    const linkedItemId = parent ? itemIds.get(parent) : undefined;
    return {
      ...line,
      ...(kind ? { lineKind: kind } : {}),
      ...(linkedItemId ? { linkedItemId } : {}),
    };
  });
}

/** One part as the snapshot functions take it, for the preview and for the invoice. */
export function toCollectiveInput(
  source: CollectiveSource,
  part: CollectivePart,
  invoice: { id: string; issueDate: Date },
): CollectiveInvoiceInput {
  const { scope, site, recipient } = source;
  return {
    tenantId: scope.tenantId,
    siteId: site.id,
    legalEntityId: site.legal_entity_id,
    invoiceId: invoice.id,
    recipient,
    billingMonth: scope.month,
    timeZone: site.timezone,
    issueDate: invoice.issueDate,
    committedAt: new Date(),
    sourceFingerprint: part.fingerprint,
    deliveries: part.deliveries.map((row) => toDelivery(row, recipient.id)),
    lines: toLines(part),
  };
}
