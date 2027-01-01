import { Prisma } from '@prisma/client';
import type {
  CollectiveInvoiceInput,
  CollectiveInvoiceLine,
  CollectiveInvoiceProblem,
} from '../../invoices/collective/collective-invoice.types.js';
import {
  openTotals,
  openTotalsByRate,
} from '../delivery/sales-delivery-open.js';
import { billableCustomerName } from '../invoice-backlog.service.js';
import { calendarDateInTimeZone } from '../helpers/invoice-number.helpers.js';
import { blockedCustomersOf } from './collective-invoice-block.js';
import { salesOrdersMissingNumber } from '../../invoices/invoice-payer-reference.helpers.js';
import type {
  CollectivePart,
  CollectiveSource,
  OpenDelivery,
} from './collective-invoice-source.js';
import { vatMayBelongToOldMonth } from './collective-invoice-vat-month.js';
import type { CollectiveOverviewRowDto } from './dto/collective-invoice-overview.dto.js';
import type {
  CollectiveInvoicePreviewDto,
  CollectivePreviewDeliveryDto,
  CollectivePreviewLineDto,
  CollectivePreviewPartDto,
  CollectivePreviewProblemDto,
  CollectivePreviewSummaryDto,
} from './dto/collective-invoice-preview.dto.js';
import type { IssuedCollectiveInvoiceDto } from './dto/issued-collective-invoice.dto.js';

/** Midnight or noon UTC of a calendar day. */
const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

/** What `toIssuedCollectiveInvoice` needs. */
export const ISSUED_INVOICE_SELECT = {
  id: true,
  invoice_number: true,
  date: true,
  due_date: true,
  total_gross: true,
} satisfies Prisma.InvoiceSelect;

export function toIssuedCollectiveInvoice(
  invoice: Prisma.InvoiceGetPayload<{ select: typeof ISSUED_INVOICE_SELECT }>,
): IssuedCollectiveInvoiceDto {
  return {
    id: invoice.id,
    invoice_number: invoice.invoice_number ?? '',
    date: dayOf(invoice.date),
    due_date: dayOf(invoice.due_date),
    total_gross: invoice.total_gross.toFixed(2),
  };
}

function toLine(line: CollectiveInvoiceLine): CollectivePreviewLineDto {
  return {
    id: line.deliveryLineId,
    part_number: line.partNumber,
    description: line.description,
    quantity: line.quantity.toFixed(3),
    unit: line.unit,
    unit_price: line.unitPrice.toFixed(2),
    line_discount_type: line.discountType,
    line_discount_value: line.discountValue?.toFixed(2) ?? null,
    net_amount: line.net.toFixed(2),
    tax_rate: line.taxRate.toFixed(2),
  };
}

function toDelivery(
  delivery: OpenDelivery,
  recipientId: string,
  lines: readonly CollectiveInvoiceLine[],
): CollectivePreviewDeliveryDto {
  const { customer } = delivery;
  return {
    id: delivery.id,
    delivery_number: delivery.delivery_number,
    delivery_date: dayOf(delivery.delivery_date),
    sales_order_id: delivery.sales_order_id,
    order_number: delivery.sales_order.order_number,
    customer_order_number: delivery.sales_order.payer_order_number ?? null,
    ordering_customer_name:
      customer.id === recipientId ? null : billableCustomerName(customer),
    picked_up_by: delivery.picked_up_by,
    net: openTotals(delivery.lines).net.toFixed(2),
    lines: lines.map(toLine),
  };
}

function toProblem(
  problem: CollectiveInvoiceProblem,
): CollectivePreviewProblemDto {
  const { code, missingFields, lineNumber, taxRate } = problem;
  return {
    code,
    ...(missingFields ? { missing_fields: missingFields } : {}),
    ...(lineNumber ? { line_number: lineNumber } : {}),
    ...(taxRate ? { tax_rate: taxRate } : {}),
  };
}

/** One invoice without its deliveries. */
function toPreviewSummary(
  source: CollectiveSource,
  part: CollectivePart,
  problems: readonly CollectiveInvoiceProblem[],
): CollectivePreviewSummaryDto {
  const { recipient } = source;
  const openLines = part.deliveries.flatMap((delivery) => delivery.lines);
  const totals = openTotals(openLines);
  return {
    fingerprint: part.fingerprint,
    delivery_count: part.deliveries.length,
    line_count: openLines.length,
    total_net: totals.net.toFixed(2),
    total_tax: totals.tax.toFixed(2),
    total_gross: totals.gross.toFixed(2),
    vat: openTotalsByRate(openLines).map(({ rate, net, tax }) => ({
      rate,
      net: net.toFixed(2),
      tax: tax.toFixed(2),
    })),
    blocked_customers: blockedCustomersOf(recipient, part.deliveries).map(
      (customer) => ({
        id: customer.id,
        name: billableCustomerName(customer),
        block_level: customer.block_level,
        block_reason: customer.block_reason,
      }),
    ),
    // AUT-4910: owner and admin can issue with a reason, so this is no hard problem.
    missing_order_number:
      salesOrdersMissingNumber(
        recipient,
        part.deliveries.map((delivery) => delivery.sales_order),
      ).length > 0,
    problems: problems.map(toProblem),
  };
}

export function toPreviewPart(
  source: CollectiveSource,
  part: CollectivePart,
  input: CollectiveInvoiceInput,
  problems: readonly CollectiveInvoiceProblem[],
): CollectivePreviewPartDto {
  const linesByDelivery = new Map<string, CollectiveInvoiceLine[]>();
  for (const line of input.lines) {
    const lines = linesByDelivery.get(line.deliveryId);
    if (lines) lines.push(line);
    else linesByDelivery.set(line.deliveryId, [line]);
  }
  return {
    ...toPreviewSummary(source, part, problems),
    deliveries: part.deliveries.map((delivery) =>
      toDelivery(
        delivery,
        source.recipient.id,
        linesByDelivery.get(delivery.id) ?? [],
      ),
    ),
  };
}

/** Whose invoice it is. */
const partiesOf = ({ recipient, site }: CollectiveSource) => ({
  recipient: { id: recipient.id, name: billableCustomerName(recipient) },
  site: { id: site.id, name: site.name },
});

/** By the calendar of the site. */
function monthStateOf({ scope: { month }, site }: CollectiveSource, now: Date) {
  const currentMonth = calendarDateInTimeZone(now, site.timezone).slice(0, 7);
  return {
    month_finished: month < currentMonth,
    vat_may_belong_to_old_month: vatMayBelongToOldMonth(
      site.legal_entity.country_iso,
      month,
      currentMonth,
    ),
  };
}

/** One row of the month-end page. `index` is the place of the part in the source. */
export function toOverviewRow(
  source: CollectiveSource,
  index: number,
  problems: readonly CollectiveInvoiceProblem[],
  now: Date,
): CollectiveOverviewRowDto {
  const part = source.parts[index];
  const returnedNet = part.deliveries.reduce(
    (sum, delivery) => sum.add(delivery.returnedNet),
    new Prisma.Decimal(0),
  );
  return {
    ...toPreviewSummary(source, part, problems),
    ...partiesOf(source),
    part_number: index + 1,
    part_count: source.parts.length,
    returned_net: returnedNet.toFixed(2),
    ...monthStateOf(source, now),
  };
}

export function toCollectivePreview(
  source: CollectiveSource,
  parts: CollectivePreviewPartDto[],
  now: Date,
): CollectiveInvoicePreviewDto {
  return {
    ...partiesOf(source),
    month: source.scope.month,
    ...monthStateOf(source, now),
    parts,
  };
}
