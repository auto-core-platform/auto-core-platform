import {
  PurchaseOrderStatus,
  StockTransferStatus,
  type PrismaClient,
} from '@prisma/client';
import { unreceivedQty } from '../stock-transfer/stock-transfer-outstanding.js';

type OnOrderDb = {
  [Table in 'purchaseOrderItem' | 'stockTransferLine']: Pick<
    PrismaClient[Table],
    'findMany'
  >;
};

export type OnOrderSource = {
  kind: 'PURCHASE_ORDER' | 'STOCK_TRANSFER';
  id: string;
  number: string;
  quantity: number;
  /** Supplier name for purchase orders; origin site name for transfers. */
  partner_name: string | null;
};

export type InventoryOnOrder = {
  quantity_on_order: number;
  on_order_sources: OnOrderSource[];
};

export const EMPTY_ON_ORDER: InventoryOnOrder = {
  quantity_on_order: 0,
  on_order_sources: [],
};

/** Ordered (SENT/PARTIAL) and not yet received. Drafts are not ordered yet. */
const OPEN_PO_STATUSES = [
  PurchaseOrderStatus.SENT,
  PurchaseOrderStatus.PARTIAL,
];

function addSource(
  map: Map<string, InventoryOnOrder>,
  itemId: string,
  source: OnOrderSource,
) {
  if (source.quantity <= 0) return;
  const entry = map.get(itemId) ?? {
    quantity_on_order: 0,
    on_order_sources: [],
  };
  entry.quantity_on_order += source.quantity;
  // Several lines of one document for the same article show as one source.
  const same = entry.on_order_sources.find(
    (existing) => existing.kind === source.kind && existing.id === source.id,
  );
  if (same) same.quantity += source.quantity;
  else entry.on_order_sources.push(source);
  map.set(itemId, entry);
}

/**
 * Open quantity per article at one site: open purchase-order lines (site of the order)
 * plus shipped, not yet received stock-transfer lines (destination site). Quantities returned or on the
 * way back to the origin site are not incoming (AUT-3543). Tenant- and site-scoped.
 */
export async function loadOnOrder(
  db: OnOrderDb,
  tenantId: string,
  siteId: string,
  itemIds: readonly string[],
): Promise<Map<string, InventoryOnOrder>> {
  const result = new Map<string, InventoryOnOrder>();
  if (itemIds.length === 0) return result;
  const [poLines, transferLines] = await Promise.all([
    db.purchaseOrderItem.findMany({
      where: {
        tenant_id: tenantId,
        catalog_item_id: { in: [...itemIds] },
        purchase_order: {
          tenant_id: tenantId,
          site_id: siteId,
          status: { in: OPEN_PO_STATUSES },
        },
      },
      select: {
        catalog_item_id: true,
        quantity: true,
        quantity_received: true,
        purchase_order: {
          select: {
            id: true,
            order_number: true,
            createdAt: true,
            vendor: { select: { name: true } },
          },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    db.stockTransferLine.findMany({
      where: {
        tenant_id: tenantId,
        catalog_item_id: { in: [...itemIds] },
        to_site_id: siteId,
        transfer: {
          tenant_id: tenantId,
          to_site_id: siteId,
          status: StockTransferStatus.SHIPPED,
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
        transfer: {
          select: {
            id: true,
            transfer_number: true,
            from_site: { select: { name: true } },
          },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
  ]);
  for (const line of poLines) {
    addSource(result, line.catalog_item_id, {
      kind: 'PURCHASE_ORDER',
      id: line.purchase_order.id,
      number: line.purchase_order.order_number,
      quantity: line.quantity.sub(line.quantity_received).toNumber(),
      partner_name: line.purchase_order.vendor.name,
    });
  }
  for (const line of transferLines) {
    addSource(result, line.catalog_item_id, {
      kind: 'STOCK_TRANSFER',
      id: line.transfer.id,
      number: line.transfer.transfer_number,
      // Returned, returning, missing and lost goods are not incoming (AUT-3543, AUT-3542).
      quantity: unreceivedQty(line).toNumber(),
      partner_name: line.transfer.from_site.name,
    });
  }
  return result;
}

export function withOnOrder<T extends { id: string }>(
  row: T,
  onOrder: ReadonlyMap<string, InventoryOnOrder>,
): T & InventoryOnOrder {
  return { ...row, ...(onOrder.get(row.id) ?? EMPTY_ON_ORDER) };
}
