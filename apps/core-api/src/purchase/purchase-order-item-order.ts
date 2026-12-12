/** Stable line order: creation time, `id` as tie-break for items created in one batch. */
export const PURCHASE_ORDER_ITEMS_ORDERED = {
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
} satisfies { orderBy: Array<{ createdAt?: 'asc'; id?: 'asc' }> };
