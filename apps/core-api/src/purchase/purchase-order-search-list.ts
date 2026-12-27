/** Applies the purchase order search (AUT-3296) to the list queries: an id filter plus the "why" of each row. */
import type { Prisma } from '@prisma/client';
import {
  searchPurchaseOrders,
  type PurchaseOrderSearchDb,
  type PurchaseOrderSearchScope,
} from './purchase-order-search.js';

export interface PurchaseOrderListSearch {
  restrict(
    where: Prisma.PurchaseOrderWhereInput,
  ): Prisma.PurchaseOrderWhereInput;
  annotate<T extends { id: string }>(row: T): T & { search_match?: string };
}

export async function resolvePurchaseOrderListSearch(
  db: PurchaseOrderSearchDb,
  scope: PurchaseOrderSearchScope,
  search: string | undefined,
): Promise<PurchaseOrderListSearch> {
  if (!search) {
    return { restrict: (where) => where, annotate: (row) => row };
  }
  const hits = await searchPurchaseOrders(db, scope, search);
  const matchById = new Map(hits.map((hit) => [hit.id, hit.match]));
  return {
    restrict: (where) => ({
      AND: [where, { id: { in: [...matchById.keys()] } }],
    }),
    annotate: (row) => {
      const match = matchById.get(row.id);
      return match ? { ...row, search_match: match } : row;
    },
  };
}
