/**
 * AUT-4527: the kinds of events that never reach the booking file (the "Missing" rows of ADR-0058). A later step
 * that exports a kind removes its loader; a single exported item drops out on its own (see `withoutExported`).
 */
export const NOT_EXPORTED_KINDS = [
  'STOCK_CORRECTION_NO_COST',
  'PARTS_ISSUE',
  'GOODS_RECEIPT',
  'CUSTOMER_BANK_PAYMENT',
  'CUSTOMER_CREDIT',
  'LEGACY_OPEN_ITEM_PAYMENT',
  'IGNORED_CREDIT',
  'OVERPAYMENT_REST',
  'SUPPLIER_PAYMENT',
  'INTERNAL_WORK',
  'SALES_DOCUMENT_UNSUPPORTED',
  'SUPPLIER_DOCUMENT_UNSUPPORTED',
] as const;

export type NotExportedKind = (typeof NOT_EXPORTED_KINDS)[number];

export type NotExportedItem = {
  /** Source record id; an export of this record later carries the same id. */
  id: string;
  kind: NotExportedKind;
  /** Calendar day (`yyyy-MM-dd`) in business time. */
  date: string;
  siteId: string | null;
  reference: string;
  party: string | null;
  quantity: string | null;
  /** `null`: ACP has no cost or value for this item. */
  amount: string | null;
  /** Cash discount taken with a supplier payment. */
  discount: string | null;
  /** Why an ignored credit was ignored. */
  reason?: string | null;
  /** A reason ACP set itself; the UI names it. */
  reasonCode?: 'SUPPLIER_BONUS' | null;
  href: string;
};
