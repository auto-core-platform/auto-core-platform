import {
  SalesOrderStatus,
  type Prisma,
  type SalesDelivery,
} from '@prisma/client';
import type { SalesDeliveryDetailDto } from './dto/sales-delivery-detail.dto.js';
import type { SalesDeliveryResponseDto } from './dto/sales-delivery-response.dto.js';
import {
  OPEN_DELIVERY_LINE_SELECT,
  openNetOf,
  openQuantityOf,
  openTotals,
} from './sales-delivery-open.js';

/** What `toSalesDeliveryResponse` needs. */
export const SALES_DELIVERY_SELECT = {
  id: true,
  sales_order_id: true,
  delivery_number: true,
  delivery_date: true,
  picked_up_by: true,
} as const;

/** What `toSalesDeliveryDetail` needs, also for an include of the order's delivery. */
export const SALES_DELIVERY_DETAIL_SELECT = {
  ...SALES_DELIVERY_SELECT,
  lines: {
    orderBy: { position: 'asc' },
    select: {
      ...OPEN_DELIVERY_LINE_SELECT,
      id: true,
      sales_order_item_id: true,
      catalog_item_id: true,
      description: true,
      part_number: true,
      unit: true,
      returns: {
        select: {
          id: true,
          quantity: true,
          return_date: true,
          returned_at: true,
          reason: true,
        },
      },
      // At most one: a line is billed once until a credit note releases it.
      invoice_links: {
        where: { released_by_credit_note_id: null },
        select: { invoice: { select: { id: true, invoice_number: true } } },
      },
    },
  },
} satisfies Prisma.SalesDeliverySelect;

type SalesDeliveryDetail = Prisma.SalesDeliveryGetPayload<{
  select: typeof SALES_DELIVERY_DETAIL_SELECT;
}>;

/** A date column is midnight UTC of its calendar day. */
const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

export function toSalesDeliveryResponse(
  delivery: Pick<SalesDelivery, keyof typeof SALES_DELIVERY_SELECT>,
): SalesDeliveryResponseDto {
  return {
    id: delivery.id,
    sales_order_id: delivery.sales_order_id,
    delivery_number: delivery.delivery_number,
    delivery_date: dayOf(delivery.delivery_date),
    picked_up_by: delivery.picked_up_by,
  };
}

/** AUT-4534: the delivery with what came back and what is still open for billing. */
export function toSalesDeliveryDetail(
  delivery: SalesDeliveryDetail,
  orderStatus: SalesOrderStatus,
): SalesDeliveryDetailDto {
  const totals = openTotals(delivery.lines);
  const returns = delivery.lines
    .flatMap((line) =>
      line.returns.map((row) => ({ ...row, delivery_line_id: line.id })),
    )
    .sort(
      (left, right) =>
        right.returned_at.getTime() - left.returned_at.getTime() ||
        left.id.localeCompare(right.id),
    );
  return {
    ...toSalesDeliveryResponse(delivery),
    lines: delivery.lines.map((line) => {
      const open = openQuantityOf(line);
      return {
        id: line.id,
        sales_order_item_id: line.sales_order_item_id,
        description: line.description,
        part_number: line.part_number,
        unit: line.unit,
        quantity: line.quantity.toString(),
        returned_quantity: line.quantity.sub(open).toString(),
        open_quantity: open.toString(),
        open_net: openNetOf(line).toFixed(2),
        books_stock: line.catalog_item_id !== null,
      };
    }),
    returns: returns.map((row) => ({
      id: row.id,
      delivery_line_id: row.delivery_line_id,
      quantity: row.quantity.toString(),
      return_date: dayOf(row.return_date),
      reason: row.reason,
    })),
    open_net: totals.net.toFixed(2),
    open_gross: totals.gross.toFixed(2),
    invoice:
      delivery.lines.flatMap((line) => line.invoice_links)[0]?.invoice ?? null,
    return_offered:
      orderStatus === SalesOrderStatus.DELIVERED &&
      delivery.lines.some((line) => openQuantityOf(line).gt(0)),
  };
}
