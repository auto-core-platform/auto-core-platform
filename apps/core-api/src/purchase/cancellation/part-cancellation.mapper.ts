import { PartCancelStatus } from '@prisma/client';
import type {
  OnOrderPartDto,
  PartCancellationEntryDto,
} from './dto/part-cancellation.dto.js';
import type { CancellationLineRow } from './part-cancellation.loader.js';
import {
  cancellationState,
  openQuantity,
  wasSent,
} from './part-cancellation.rules.js';

export const partLabel = (item: { sku: string; name: string }): string =>
  `${item.sku} · ${item.name}`;

const isoDay = (date: Date | null): string | null =>
  date ? date.toISOString().slice(0, 10) : null;

function source(line: CancellationLineRow) {
  const order =
    line.parts_reservation?.workshop_task_line_item.workshop_task
      .workshop_order;
  if (order) {
    return {
      sourceType: 'WORKSHOP' as const,
      sourceId: order.id,
      sourceNumber: order.order_number,
    };
  }
  return line.sales_order_id
    ? {
        sourceType: 'SALES' as const,
        sourceId: line.sales_order_id,
        sourceNumber: line.sales_order?.order_number ?? null,
      }
    : { sourceType: null, sourceId: null, sourceNumber: null };
}

const NO_RECORD = {
  wish: null,
  method: null,
  contactName: null,
  costAmount: null,
  costNote: null,
};

function record(line: CancellationLineRow) {
  const entry = line.cancellation;
  if (!entry) return NO_RECORD;
  return {
    wish: entry.wish,
    method: entry.method,
    contactName: entry.contact_name,
    costAmount: entry.cost_amount?.toString() ?? null,
    costNote: entry.cost_note,
  };
}

/** State NONE: a line of the order that nothing was done about yet (order page only). */
export function toEntry(line: CancellationLineRow): PartCancellationEntryDto {
  const order = line.purchase_order;
  const state =
    cancellationState(line) ??
    (line.cancellation?.status === PartCancelStatus.CONFIRMED
      ? 'CONFIRMED'
      : 'NONE');
  return {
    purchaseOrderItemId: line.id,
    purchaseOrderId: order.id,
    purchaseOrderNumber: order.order_number,
    supplierName: order.vendor.name,
    partLabel: partLabel(line.catalog_item),
    quantity: openQuantity(line).toString(),
    unit: line.catalog_item.unit,
    catalogItemId: line.catalog_item_id,
    orderSent: wasSent(order),
    expectedDate: isoDay(order.expected_delivery_date),
    ...source(line),
    ...record(line),
    state,
  };
}

/** `lineId` is the job or customer line the part was ordered for. */
export function toOnOrderPart(
  line: CancellationLineRow,
  lineId: string,
): OnOrderPartDto {
  const order = line.purchase_order;
  return {
    purchaseOrderItemId: line.id,
    lineId,
    partLabel: partLabel(line.catalog_item),
    supplierName: order.vendor.name,
    state: !wasSent(order)
      ? 'DRAFT'
      : line.quantity_received.gt(0)
        ? 'PARTIAL'
        : 'ORDERED',
    expectedDate: isoDay(order.expected_delivery_date),
    quantity: openQuantity(line).toString(),
    unit: line.catalog_item.unit,
  };
}
