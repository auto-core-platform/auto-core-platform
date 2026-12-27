/**
 * Purchase order search (AUT-3296): order number, supplier (name, account and own customer number), line (part
 * number and name, workshop job, plate) and delivery note. Raw SQL is banned (ADR-0013) and Prisma cannot ignore
 * separators, so the searchable values are read as flat, tenant-scoped rows and matched in memory.
 */
import type { Prisma } from '@prisma/client';
import {
  matchFuzzy,
  matchLiteral,
  PURCHASE_ORDER_MATCH_SCORE,
  type FieldsMatch,
  type SearchField,
} from './purchase-order-search-match.js';

type SearchTable =
  | 'purchaseOrder'
  | 'purchaseOrderItem'
  | 'purchaseReceipt'
  | 'partsReservation'
  | 'vendor'
  | 'catalogItem';

/** Read access only, so the scope-context snapshot reader of the list fits too. */
export type PurchaseOrderSearchDb = {
  [Table in SearchTable]: Pick<Prisma.TransactionClient[Table], 'findMany'>;
};

export interface PurchaseOrderSearchScope {
  tenantId: string;
  siteIds: string[];
}

export interface PurchaseOrderSearchHit {
  id: string;
  orderNumber: string;
  siteId: string | null;
  vendorName: string;
  score: number;
  fuzzy: boolean;
  /** Why the order matches, when neither number nor supplier name says so. */
  match: string | null;
}

/** Searchable values per order; equal values share one field. */
class OrderFields {
  private readonly shared = new Map<string, SearchField>();
  private readonly byOrder = new Map<string, Set<SearchField>>();

  add(orderId: string, ...values: (string | null | undefined)[]): void {
    let fields = this.byOrder.get(orderId);
    if (!fields) this.byOrder.set(orderId, (fields = new Set()));
    for (const value of values) {
      if (value) fields.add(this.field(value));
    }
  }

  of(orderId: string): SearchField[] {
    return [...(this.byOrder.get(orderId) ?? [])];
  }

  private field(value: string): SearchField {
    let field = this.shared.get(value);
    if (!field) this.shared.set(value, (field = { value }));
    return field;
  }
}

async function loadLineFields(
  db: PurchaseOrderSearchDb,
  { tenantId, siteIds }: PurchaseOrderSearchScope,
  byOrder: OrderFields,
): Promise<void> {
  const ofSite = { tenant_id: tenantId, site_id: { in: siteIds } };
  const items = await db.purchaseOrderItem.findMany({
    where: { tenant_id: tenantId, purchase_order: ofSite },
    select: { purchase_order_id: true, catalog_item_id: true },
  });
  const parts = await db.catalogItem.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: [...new Set(items.map((item) => item.catalog_item_id))] },
    },
    select: { id: true, sku: true, name: true },
  });
  const partById = new Map(parts.map((part) => [part.id, part]));
  for (const item of items) {
    const part = partById.get(item.catalog_item_id);
    byOrder.add(item.purchase_order_id, part?.sku, part?.name);
  }
}

/** Delivery notes of booked (not reversed) receipts, and the workshop job and plate a line is reserved for. */
async function loadDocumentFields(
  db: PurchaseOrderSearchDb,
  { tenantId, siteIds }: PurchaseOrderSearchScope,
  byOrder: OrderFields,
): Promise<void> {
  const ofSite = { tenant_id: tenantId, site_id: { in: siteIds } };
  const [receipts, reservations] = await Promise.all([
    db.purchaseReceipt.findMany({
      where: {
        tenant_id: tenantId,
        purchase_order: ofSite,
        reversed_at: null,
        delivery_note_number: { not: null },
      },
      select: { purchase_order_id: true, delivery_note_number: true },
    }),
    db.partsReservation.findMany({
      where: {
        tenant_id: tenantId,
        purchase_order_item: { purchase_order: ofSite },
      },
      select: {
        purchase_order_item: { select: { purchase_order_id: true } },
        workshop_task_line_item: {
          select: {
            workshop_task: {
              select: {
                workshop_order: {
                  select: {
                    order_number: true,
                    vehicle: { select: { plate: true } },
                  },
                },
              },
            },
          },
        },
      },
    }),
  ]);
  for (const receipt of receipts) {
    byOrder.add(receipt.purchase_order_id, receipt.delivery_note_number);
  }
  for (const reservation of reservations) {
    const orderId = reservation.purchase_order_item?.purchase_order_id;
    const job =
      reservation.workshop_task_line_item.workshop_task.workshop_order;
    if (orderId) byOrder.add(orderId, job.order_number, job.vehicle.plate);
  }
}

async function loadCandidates(
  db: PurchaseOrderSearchDb,
  scope: PurchaseOrderSearchScope,
) {
  const { tenantId, siteIds } = scope;
  const ofSite = { tenant_id: tenantId, site_id: { in: siteIds } };
  const byOrder = new OrderFields();
  const [orders] = await Promise.all([
    db.purchaseOrder.findMany({
      where: ofSite,
      select: {
        id: true,
        order_number: true,
        site_id: true,
        vendor_id: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    }),
    loadLineFields(db, scope, byOrder),
    loadDocumentFields(db, scope, byOrder),
  ]);
  const vendors = await db.vendor.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: [...new Set(orders.map((order) => order.vendor_id))] },
    },
    select: {
      id: true,
      name: true,
      account_number: true,
      own_customer_number: true,
    },
  });
  const vendorById = new Map(vendors.map((vendor) => [vendor.id, vendor]));
  return orders.map((order) => {
    const vendor = vendorById.get(order.vendor_id);
    const vendorName = vendor?.name ?? '';
    byOrder.add(order.id, vendor?.account_number, vendor?.own_customer_number);
    const fields: SearchField[] = [
      { value: order.order_number, visible: true },
      { value: vendorName, visible: true },
      ...byOrder.of(order.id),
    ];
    return { order, vendorName, fields };
  });
}

/** Hits, newest first. Similarity hits are only returned when nothing matches literally. */
export async function searchPurchaseOrders(
  db: PurchaseOrderSearchDb,
  scope: PurchaseOrderSearchScope,
  query: string,
): Promise<PurchaseOrderSearchHit[]> {
  const candidates = await loadCandidates(db, scope);
  const collect = (
    matcher: (query: string, fields: SearchField[]) => FieldsMatch | null,
  ): PurchaseOrderSearchHit[] =>
    candidates.flatMap(({ order, vendorName, fields }) => {
      const found = matcher(query, fields);
      if (!found) return [];
      return [
        {
          id: order.id,
          orderNumber: order.order_number,
          siteId: order.site_id,
          vendorName,
          score: PURCHASE_ORDER_MATCH_SCORE[found.tier],
          fuzzy: found.tier === 'fuzzy',
          match: found.reason,
        },
      ];
    });
  const literal = collect(matchLiteral);
  return literal.length > 0 ? literal : collect(matchFuzzy);
}
