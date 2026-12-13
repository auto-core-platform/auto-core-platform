/** Stable line order: entry position, then creation time and `id` as tie-breaks. */
export const PURCHASE_ORDER_ITEMS_ORDERED = {
  orderBy: [{ line_no: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
} satisfies {
  orderBy: Array<{ line_no?: 'asc'; createdAt?: 'asc'; id?: 'asc' }>;
};
