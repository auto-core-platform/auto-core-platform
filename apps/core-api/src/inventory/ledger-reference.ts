import type { TransactionType } from '@prisma/client';

export type LedgerReferenceKind =
  | 'MANUAL_RECEIPT'
  | 'MANUAL_ADJUSTMENT'
  | 'MANUAL_REVERSAL'
  | 'REVALUATION'
  | 'OPENING_STOCK'
  | 'TRANSFER'
  | 'STOCK_TRANSFER'
  | 'PURCHASE_ORDER'
  | 'INVENTORY_COUNT'
  | 'INVOICE'
  | 'DELIVERY_NOTE'
  | 'WORK_ORDER'
  | 'OTHER';

export type LedgerReference = {
  kind: LedgerReferenceKind;
  /** Human document number (e.g. PO-2026-0003); never an internal id. */
  number: string | null;
  /** Target of the document link; null when the row has no document page. */
  document_id: string | null;
};

export type LedgerReferenceRow = {
  type: TransactionType;
  reference_id: string | null;
  movement_group_id: string | null;
  stock_transfer: { id: string; transfer_number: string } | null;
  workOrder: { id: string; order_number: string } | null;
};

export type LedgerReferenceLookups = {
  purchaseOrders: ReadonlyMap<string, string>;
  inventoryCounts: ReadonlyMap<string, string>;
  invoices: ReadonlyMap<string, string>;
};

const FIXED_KINDS: Record<string, LedgerReferenceKind> = {
  'manual-receipt': 'MANUAL_RECEIPT',
  'manual-adjustment': 'MANUAL_ADJUSTMENT',
  'manual-adjustment-reversal': 'MANUAL_REVERSAL',
  'manual-adjustment-revaluation': 'REVALUATION',
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const none = (kind: LedgerReferenceKind): LedgerReference => ({
  kind,
  number: null,
  document_id: null,
});

export function classifyLedgerReference(
  row: LedgerReferenceRow,
  lookups: LedgerReferenceLookups,
): LedgerReference {
  if (row.stock_transfer) {
    return {
      kind: 'STOCK_TRANSFER',
      number: row.stock_transfer.transfer_number,
      document_id: row.stock_transfer.id,
    };
  }
  if (row.workOrder) {
    return {
      kind: 'WORK_ORDER',
      number: row.workOrder.order_number,
      document_id: row.workOrder.id,
    };
  }
  const ref = row.reference_id;
  const fixed = ref ? FIXED_KINDS[ref] : undefined;
  if (fixed) return none(fixed);
  if (
    ref &&
    (ref.startsWith('SEED_SCRIPT') || ref.startsWith('migration-opening:'))
  ) {
    return none('OPENING_STOCK');
  }
  if (row.movement_group_id && row.movement_group_id === ref) {
    return none('TRANSFER');
  }
  if (ref) {
    const poId = lookups.purchaseOrders.get(ref);
    if (poId) return { kind: 'PURCHASE_ORDER', number: ref, document_id: poId };
    const countId = lookups.inventoryCounts.get(ref);
    if (countId)
      return { kind: 'INVENTORY_COUNT', number: ref, document_id: countId };
    const invoiceId = lookups.invoices.get(ref);
    if (invoiceId)
      return { kind: 'INVOICE', number: ref, document_id: invoiceId };
    // Free text the user typed when receiving stock ("Referenz / Lieferschein").
    if (row.type === 'PURCHASE_RECEIPT' && !UUID_PATTERN.test(ref)) {
      return { kind: 'DELIVERY_NOTE', number: ref, document_id: null };
    }
  }
  if (row.type === 'INITIAL_BALANCE') return none('OPENING_STOCK');
  return none('OTHER');
}
