import {
  PartCancelStatus,
  PartsReservationStatus,
  Prisma,
  PurchaseOrderStatus,
  SalesPartCancelDecision,
  type SalesOrderStatus,
} from '@prisma/client';
import { isAbandonedSupplierLine } from '../../sales/counter-parts/counter-parts.helpers.js';

/** Orders whose open lines can still be changed or cancelled. */
export const OPEN_ORDER_STATUSES: PurchaseOrderStatus[] = [
  PurchaseOrderStatus.DRAFT,
  PurchaseOrderStatus.SENT,
  PurchaseOrderStatus.PARTIAL,
];

/** What the list shows: still to decide, requested, goods came anyway, refused, or to return. */
export type PartCancellationState =
  'OPEN' | 'REQUESTED' | 'ARRIVED' | 'REJECTED' | 'RETURN';

export interface CancellationLine {
  quantity: Prisma.Decimal;
  quantity_received: Prisma.Decimal;
  catalog_item_id: string;
  sales_order_id: string | null;
  sales_cancel_decision: SalesPartCancelDecision | null;
  sales_order_item: { catalog_item_id: string | null } | null;
  sales_order: { status: SalesOrderStatus } | null;
  parts_reservation: {
    status: PartsReservationStatus;
    detached_at: Date | null;
  } | null;
  purchase_order: { status: PurchaseOrderStatus; sent_at: Date | null };
  cancellation: {
    status: PartCancelStatus | null;
    closed_at: Date | null;
    received_at_request: Prisma.Decimal;
  } | null;
}

export function openQuantity(line: {
  quantity: Prisma.Decimal;
  quantity_received: Prisma.Decimal;
}): Prisma.Decimal {
  return Prisma.Decimal.max(line.quantity.sub(line.quantity_received), 0);
}

/** A draft that never left the house is changed without telling the supplier. */
export function wasSent(order: {
  status: PurchaseOrderStatus;
  sent_at: Date | null;
}): boolean {
  return order.sent_at !== null || order.status !== PurchaseOrderStatus.DRAFT;
}

/** The job or customer line this part was ordered for no longer wants it. */
export function isAbandonedLine(line: CancellationLine): boolean {
  const reservation = line.parts_reservation;
  if (
    reservation?.status === PartsReservationStatus.CANCELLED &&
    reservation.detached_at !== null
  ) {
    return true;
  }
  return (
    line.sales_order_id !== null &&
    (line.sales_cancel_decision === null ||
      line.sales_cancel_decision === SalesPartCancelDecision.CANCEL_ORDER) &&
    isAbandonedSupplierLine(line)
  );
}

/** The state of the line in the parts department's list; null when it has nothing to do there. */
export function cancellationState(
  line: CancellationLine,
): PartCancellationState | null {
  if (line.purchase_order.status === PurchaseOrderStatus.CANCELLED) return null;
  const record = line.cancellation;
  if (record?.closed_at) return null;
  switch (record?.status) {
    case PartCancelStatus.REQUESTED:
      return line.quantity_received.gt(record.received_at_request)
        ? 'ARRIVED'
        : 'REQUESTED';
    case PartCancelStatus.REJECTED:
      return 'REJECTED';
    case PartCancelStatus.RETURN:
      return 'RETURN';
    default:
      return isAbandonedLine(line) &&
        openQuantity(line).gt(0) &&
        OPEN_ORDER_STATUSES.includes(line.purchase_order.status)
        ? 'OPEN'
        : null;
  }
}
