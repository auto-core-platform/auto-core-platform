import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  PurchaseOrderStatus,
} from '@prisma/client';
import { PURCHASE_ERROR_CODES } from './purchase.constants.js';

import Decimal = Prisma.Decimal;

export const RECEIPT_REVERSAL_BLOCKS = [
  PURCHASE_ERROR_CODES.PURCHASE_RECEIPT_ALREADY_REVERSED,
  PURCHASE_ERROR_CODES.PURCHASE_ORDER_CANCELLED_READ_ONLY,
  PURCHASE_ERROR_CODES.PURCHASE_RECEIPT_REVERSAL_UNLINKED,
  PURCHASE_ERROR_CODES.PURCHASE_RECEIPT_REVERSAL_INVOICED,
  PURCHASE_ERROR_CODES.PURCHASE_RECEIPT_REVERSAL_CONSUMED,
] as const;

export type ReceiptReversalBlock = (typeof RECEIPT_REVERSAL_BLOCKS)[number];

export const REVERSAL_ORDER_INCLUDE = {
  items: {
    include: {
      parts_reservation: {
        include: {
          workshop_task_line_item: {
            select: { id: true, workshop_task_id: true },
          },
        },
      },
    },
  },
} satisfies Prisma.PurchaseOrderInclude;

export type ReversalOrder = Prisma.PurchaseOrderGetPayload<{
  include: typeof REVERSAL_ORDER_INCLUDE;
}>;

export const REVERSAL_LEDGER_INCLUDE = {
  reversed_by: { select: { id: true } },
  parts_reservation: {
    include: {
      workshop_task_line_item: {
        select: { id: true, workshop_task_id: true },
      },
    },
  },
} satisfies Prisma.InventoryTransactionInclude;

export type ReversalLedgerRow = Prisma.InventoryTransactionGetPayload<{
  include: typeof REVERSAL_LEDGER_INCLUDE;
}>;

export type ReversalReceipt = {
  reversed_at: Date | null;
  lines: Array<{
    purchase_order_item_id: string;
    quantity: Decimal;
    ledger_transaction_id: string | null;
    quantity_over_accepted: Decimal;
    quantity_rejected: Decimal;
  }>;
};

export type ReversalStock = {
  id: string;
  catalog_item_id: string;
  location_id: string;
  quantity_on_hand: Decimal;
  quantity_reserved: Decimal;
};

/**
 * Where the received goods of a line sit now: as free stock, staged in the job tote of the line's reservation, or
 * held in a bin by the slice split off for the order when no tote was free (AUT-2759).
 */
export type ReversalSource = 'FREE' | 'TOTE' | 'HELD';

export type ReversalPlanLine = {
  line: ReversalReceipt['lines'][number];
  item: ReversalOrder['items'][number];
  row: ReversalLedgerRow;
  stockId: string;
  source: ReversalSource;
};

export type ReversalPlan =
  { block: ReceiptReversalBlock } | { block: null; lines: ReversalPlanLine[] };

export function stockKeyOf(catalogItemId: string, locationId: string): string {
  return `${catalogItemId}:${locationId}`;
}

function orderBlock(
  receipt: ReversalReceipt,
  status: PurchaseOrderStatus,
): ReceiptReversalBlock | null {
  if (receipt.reversed_at) {
    return PURCHASE_ERROR_CODES.PURCHASE_RECEIPT_ALREADY_REVERSED;
  }
  return status === PurchaseOrderStatus.CANCELLED
    ? PURCHASE_ERROR_CODES.PURCHASE_ORDER_CANCELLED_READ_ONLY
    : null;
}

function sourceOf(
  item: ReversalOrder['items'][number],
  row: ReversalLedgerRow,
): ReversalSource {
  if (!row.parts_reservation_id) return 'FREE';
  return row.parts_reservation_id === item.parts_reservation?.id
    ? 'TOTE'
    : 'HELD';
}

/** The job tote still holds the quantity: nothing of it was picked up, released or moved. */
function isStillStaged(row: ReversalLedgerRow, quantity: Decimal): boolean {
  const reservation = row.parts_reservation;
  return Boolean(
    reservation &&
    reservation.detached_at === null &&
    reservation.status !== PartsReservationStatus.CANCELLED &&
    reservation.location_id === row.location_id &&
    reservation.quantity_staged.gte(quantity) &&
    reservation.quantity_received.gte(quantity),
  );
}

/** The split slice is untouched, and the order slice it came from was not released in the meantime. */
function isStillHeld(
  item: ReversalOrder['items'][number],
  row: ReversalLedgerRow,
  quantity: Decimal,
): boolean {
  const slice = row.parts_reservation;
  const origin = item.parts_reservation;
  if (!slice || !origin) return false;
  const released = origin.detached_at !== null && origin.quantity.gt(0);
  return !released && isUntouchedSlice(slice, quantity);
}

function isUntouchedSlice(
  slice: NonNullable<ReversalLedgerRow['parts_reservation']>,
  quantity: Decimal,
): boolean {
  return (
    slice.kind === PartsReservationKind.ON_HAND &&
    slice.status === PartsReservationStatus.OPEN &&
    slice.detached_at === null &&
    slice.quantity.eq(quantity) &&
    slice.quantity_staged.eq(0) &&
    slice.quantity_consumed.eq(0)
  );
}

/** How much of the bin's stock this kind of receipt may still take. */
function availableOf(stock: ReversalStock, source: ReversalSource): Decimal {
  if (source === 'FREE') {
    return stock.quantity_on_hand.sub(stock.quantity_reserved);
  }
  return source === 'HELD'
    ? Decimal.min(stock.quantity_on_hand, stock.quantity_reserved)
    : stock.quantity_on_hand;
}

function isUntouched(
  source: ReversalSource,
  item: ReversalOrder['items'][number],
  row: ReversalLedgerRow,
  quantity: Decimal,
): boolean {
  if (source === 'FREE') return true;
  return source === 'TOTE'
    ? isStillStaged(row, quantity)
    : isStillHeld(item, row, quantity);
}

/**
 * Decides whether a whole receipt can be taken back, and from where. Used for the reason shown next to the button
 * and, under the order locks, for the booking itself.
 */
export function planReceiptReversal(input: {
  receipt: ReversalReceipt;
  order: ReversalOrder;
  ledgerRows: ReadonlyMap<string, ReversalLedgerRow>;
  stocks: ReadonlyMap<string, ReversalStock>;
}): ReversalPlan {
  const blocked = orderBlock(input.receipt, input.order.status);
  if (blocked) return { block: blocked };

  const items = new Map(input.order.items.map((item) => [item.id, item]));
  const taken = new Map<string, Decimal>();
  // A receipt can post one order line in two rows (job and surplus, AUT-3292).
  const takenFromItem = new Map<string, Decimal>();
  const lines: ReversalPlanLine[] = [];
  for (const line of input.receipt.lines) {
    const item = items.get(line.purchase_order_item_id);
    const row = input.ledgerRows.get(line.ledger_transaction_id ?? '');
    if (!item || !row) {
      return {
        block: PURCHASE_ERROR_CODES.PURCHASE_RECEIPT_REVERSAL_UNLINKED,
      };
    }
    const ofItem = (takenFromItem.get(item.id) ?? new Decimal(0)).add(
      line.quantity,
    );
    takenFromItem.set(item.id, ofItem);
    if (item.quantity_received.sub(item.quantity_invoiced).lt(ofItem)) {
      return {
        block: PURCHASE_ERROR_CODES.PURCHASE_RECEIPT_REVERSAL_INVOICED,
      };
    }
    const source = sourceOf(item, row);
    const key = stockKeyOf(row.item_id, row.location_id);
    const stock = input.stocks.get(key);
    const needed = (taken.get(`${source}:${key}`) ?? new Decimal(0)).add(
      line.quantity,
    );
    if (
      !stock ||
      row.reversed_by.length > 0 ||
      !isUntouched(source, item, row, line.quantity) ||
      availableOf(stock, source).lt(needed)
    ) {
      return {
        block: PURCHASE_ERROR_CODES.PURCHASE_RECEIPT_REVERSAL_CONSUMED,
      };
    }
    taken.set(`${source}:${key}`, needed);
    lines.push({ line, item, row, stockId: stock.id, source });
  }
  return { block: null, lines };
}
