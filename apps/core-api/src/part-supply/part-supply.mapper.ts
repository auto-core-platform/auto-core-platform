import { Prisma, PurchaseOrderStatus } from '@prisma/client';
import { siteDayDate } from '../common/i18n/vienna-date-time.js';
import type {
  PartSupplyLineDto,
  PartSupplyOrderDto,
  PartSupplyTransferDto,
} from './dto/part-supply.dto.js';

/** Sent and not fully received: a draft is not ordered yet, a completed or cancelled order brings nothing. */
const AWAITED_STATUSES: ReadonlySet<PurchaseOrderStatus> = new Set([
  PurchaseOrderStatus.SENT,
  PurchaseOrderStatus.PARTIAL,
]);

/** Selected on purpose: no unit costs leave this view. */
export const SUPPLY_ORDER_ITEM_SELECT = {
  quantity: true,
  quantity_received: true,
  purchase_order: {
    select: {
      id: true,
      order_number: true,
      status: true,
      expected_delivery_date: true,
      vendor: { select: { name: true } },
    },
  },
} satisfies Prisma.PurchaseOrderItemSelect;

export type SupplyOrderItem = Prisma.PurchaseOrderItemGetPayload<{
  select: typeof SUPPLY_ORDER_ITEM_SELECT;
}>;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

export interface SupplyDates {
  now: Date;
  /** When the car is promised to the customer; sales orders have no such date. */
  promisedAt: Date | null;
}

function toSupplyOrder(
  { purchase_order: order }: SupplyOrderItem,
  { now, promisedAt }: SupplyDates,
): PartSupplyOrderDto {
  const expected = order.expected_delivery_date;
  return {
    purchaseOrderId: order.id,
    orderNumber: order.order_number,
    vendorName: order.vendor.name,
    expectedDate: expected ? isoDay(expected) : null,
    overdue: expected !== null && expected < siteDayDate(now),
    afterPromised:
      expected !== null &&
      promisedAt !== null &&
      expected > siteDayDate(promisedAt),
  };
}

/** The purchase orders still bringing something of these order items, each once. */
export function toSupplyOrders(
  items: readonly SupplyOrderItem[],
  dates: SupplyDates,
): PartSupplyOrderDto[] {
  const awaited = items.filter(
    (item) =>
      AWAITED_STATUSES.has(item.purchase_order.status) &&
      item.quantity.gt(item.quantity_received),
  );
  const byOrder = new Map(
    awaited.map((item) => [item.purchase_order.id, toSupplyOrder(item, dates)]),
  );
  return [...byOrder.values()];
}

export function toSupplyLine(
  lineId: string,
  orders: PartSupplyOrderDto[],
  transfers: PartSupplyTransferDto[] = [],
): PartSupplyLineDto[] {
  return orders.length || transfers.length
    ? [{ lineId, orders, transfers }]
    : [];
}
