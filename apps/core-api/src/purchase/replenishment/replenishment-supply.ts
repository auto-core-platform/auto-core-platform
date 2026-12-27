import {
  PartsReservationStatus,
  Prisma,
  PurchaseOrderStatus,
  StockTransferStatus,
} from '@prisma/client';
import { loadOnOrder } from '../../inventory/inventory-on-order.js';
import { unreceivedQty } from '../../stock-transfer/stock-transfer-outstanding.js';

type SupplyDb = Pick<
  Prisma.TransactionClient,
  'purchaseOrderItem' | 'stockTransferLine'
>;

const ZERO = new Prisma.Decimal(0);

/** A draft counts too: a part that was just ordered from this list must not be proposed again. */
const OPEN_STATUSES = [
  PurchaseOrderStatus.DRAFT,
  PurchaseOrderStatus.SENT,
  PurchaseOrderStatus.PARTIAL,
];

const ACTIVE_RESERVATIONS: PartsReservationStatus[] = [
  PartsReservationStatus.OPEN,
  PartsReservationStatus.ORDERED,
];

type PoLine = {
  catalog_item_id: string;
  quantity: Prisma.Decimal;
  quantity_received: Prisma.Decimal;
  sales_order_item_id: string | null;
  purchase_order: { status: PurchaseOrderStatus };
  parts_reservation: {
    status: PartsReservationStatus;
    quantity: Prisma.Decimal;
    quantity_received: Prisma.Decimal;
    detached_at: Date | null;
  } | null;
};

/** Open quantity of a supplier line that a counter order or a workshop job already claims. */
function claimedQuantity(line: PoLine, open: Prisma.Decimal): Prisma.Decimal {
  if (line.sales_order_item_id) return open;
  const reservation = line.parts_reservation;
  if (
    !reservation ||
    reservation.detached_at ||
    !ACTIVE_RESERVATIONS.includes(reservation.status)
  ) {
    return ZERO;
  }
  const outstanding = reservation.quantity.sub(reservation.quantity_received);
  return Prisma.Decimal.min(open, Prisma.Decimal.max(outstanding, ZERO));
}

function add(
  map: Map<string, Prisma.Decimal>,
  itemId: string,
  quantity: Prisma.Decimal.Value,
) {
  map.set(itemId, (map.get(itemId) ?? ZERO).add(quantity));
}

/**
 * Stock on its way to the site that nothing else claims, per article: open supplier orders (drafts included) and
 * shipped transfers, minus what is ordered or moved for a counter order or workshop job. Tenant- and site-scoped.
 */
export async function loadFreeIncoming(
  db: SupplyDb,
  tenantId: string,
  siteId: string,
  itemIds: string[],
): Promise<Map<string, Prisma.Decimal>> {
  const [onOrder, poLines, jobTransfers] = await Promise.all([
    loadOnOrder(db, tenantId, siteId, itemIds),
    db.purchaseOrderItem.findMany({
      where: {
        tenant_id: tenantId,
        catalog_item_id: { in: itemIds },
        purchase_order: {
          tenant_id: tenantId,
          site_id: siteId,
          status: { in: OPEN_STATUSES },
        },
      },
      select: {
        catalog_item_id: true,
        quantity: true,
        quantity_received: true,
        sales_order_item_id: true,
        purchase_order: { select: { status: true } },
        parts_reservation: {
          select: {
            status: true,
            quantity: true,
            quantity_received: true,
            detached_at: true,
          },
        },
      },
    }),
    db.stockTransferLine.findMany({
      where: {
        tenant_id: tenantId,
        catalog_item_id: { in: itemIds },
        to_site_id: siteId,
        transfer: {
          tenant_id: tenantId,
          to_site_id: siteId,
          status: StockTransferStatus.SHIPPED,
          workshop_order_id: { not: null },
        },
      },
      select: {
        catalog_item_id: true,
        shipped_qty: true,
        received_qty: true,
        returned_qty: true,
        returning_qty: true,
        missing_qty: true,
        lost_qty: true,
      },
    }),
  ]);

  const incoming = new Map<string, Prisma.Decimal>();
  for (const [itemId, entry] of onOrder) {
    add(incoming, itemId, entry.quantity_on_order);
  }
  for (const line of poLines) {
    const open = Prisma.Decimal.max(
      line.quantity.sub(line.quantity_received),
      ZERO,
    );
    // Sent orders are already in `onOrder`; drafts are not.
    if (line.purchase_order.status === PurchaseOrderStatus.DRAFT) {
      add(incoming, line.catalog_item_id, open);
    }
    add(incoming, line.catalog_item_id, claimedQuantity(line, open).neg());
  }
  for (const line of jobTransfers) {
    add(incoming, line.catalog_item_id, unreceivedQty(line).neg());
  }
  return new Map(
    [...incoming].map(([itemId, quantity]) => [
      itemId,
      Prisma.Decimal.max(quantity, ZERO),
    ]),
  );
}
