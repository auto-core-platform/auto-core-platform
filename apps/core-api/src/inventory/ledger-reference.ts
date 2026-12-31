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
  | 'CREDIT_NOTE'
  | 'DELIVERY_NOTE'
  | 'SALES_DELIVERY'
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
  creditNotes: ReadonlyMap<string, string>;
  /** Own delivery note number to its sales order: a delivery has no page (AUT-4530). */
  salesDeliveries: ReadonlyMap<string, string>;
};

const FIXED_KINDS: Record<string, LedgerReferenceKind> = {
  'manual-receipt': 'MANUAL_RECEIPT',
  'manual-receipt-reversal': 'MANUAL_REVERSAL',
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

function classifyByRelation(row: LedgerReferenceRow): LedgerReference | null {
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
  return null;
}

function classifyByCode(row: LedgerReferenceRow): LedgerReference | null {
  const ref = row.reference_id;
  if (!ref) return null;
  const fixed = FIXED_KINDS[ref];
  if (fixed) return none(fixed);
  if (ref.startsWith('SEED_SCRIPT') || ref.startsWith('migration-opening:')) {
    return none('OPENING_STOCK');
  }
  if (row.movement_group_id === ref) return none('TRANSFER');
  return null;
}

function classifyByNumber(
  row: LedgerReferenceRow,
  ref: string,
  lookups: LedgerReferenceLookups,
): LedgerReference | null {
  // Only our own handover issues parts under this number; a typed supplier paper stays DELIVERY_NOTE.
  const salesOrderId =
    row.type === 'SALE_ISSUE' ? lookups.salesDeliveries.get(ref) : undefined;
  if (salesOrderId) {
    return { kind: 'SALES_DELIVERY', number: ref, document_id: salesOrderId };
  }
  const documents = [
    ['PURCHASE_ORDER', lookups.purchaseOrders],
    ['INVENTORY_COUNT', lookups.inventoryCounts],
    ['INVOICE', lookups.invoices],
    ['CREDIT_NOTE', lookups.creditNotes],
  ] as const;
  for (const [kind, ids] of documents) {
    const id = ids.get(ref);
    if (id) return { kind, number: ref, document_id: id };
  }
  // Free text the user typed when receiving stock ("Referenz / Lieferschein").
  if (row.type === 'PURCHASE_RECEIPT' && !UUID_PATTERN.test(ref)) {
    return { kind: 'DELIVERY_NOTE', number: ref, document_id: null };
  }
  return null;
}

export function classifyLedgerReference(
  row: LedgerReferenceRow,
  lookups: LedgerReferenceLookups,
): LedgerReference {
  const ref = row.reference_id;
  // A receipt into a job tote also carries the work order; its own document is the PO.
  const receiptPo =
    ref && row.type === 'PURCHASE_RECEIPT'
      ? lookups.purchaseOrders.get(ref)
      : undefined;
  if (ref && receiptPo) {
    return { kind: 'PURCHASE_ORDER', number: ref, document_id: receiptPo };
  }
  return (
    classifyByRelation(row) ??
    classifyByCode(row) ??
    (ref ? classifyByNumber(row, ref, lookups) : null) ??
    none(row.type === 'INITIAL_BALANCE' ? 'OPENING_STOCK' : 'OTHER')
  );
}
