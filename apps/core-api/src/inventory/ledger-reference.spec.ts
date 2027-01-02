import { describe, expect, it } from 'vitest';
import {
  classifyLedgerReference,
  type LedgerReferenceRow,
} from './ledger-reference.js';

const lookups = {
  purchaseOrders: new Map([['PO-2026-0003', 'po-id']]),
  inventoryCounts: new Map([['CNT-1', 'cnt-id']]),
  invoices: new Map([['INV-2026-0007', 'inv-id']]),
  creditNotes: new Map([['CN-2026-0026', 'cn-id']]),
  salesDeliveries: new Map([['LS-2026-000123', 'so-id']]),
};

const row = (over: Partial<LedgerReferenceRow>): LedgerReferenceRow => ({
  type: 'ADJUSTMENT',
  reference_id: null,
  movement_group_id: null,
  stock_transfer: null,
  workOrder: null,
  ...over,
});

describe('classifyLedgerReference', () => {
  it.each([
    ['manual-receipt', 'MANUAL_RECEIPT'],
    ['manual-adjustment', 'MANUAL_ADJUSTMENT'],
    ['manual-adjustment-reversal', 'MANUAL_REVERSAL'],
    ['manual-adjustment-revaluation', 'REVALUATION'],
    ['SEED_SCRIPT', 'OPENING_STOCK'],
    ['SEED_SCRIPT_REBIN', 'OPENING_STOCK'],
    ['migration-opening:2026-01-01', 'OPENING_STOCK'],
  ])('maps %s to %s without exposing the raw value', (reference_id, kind) => {
    expect(classifyLedgerReference(row({ reference_id }), lookups)).toEqual({
      kind,
      number: null,
      document_id: null,
    });
  });

  it('treats a movement group id as a bin transfer without number', () => {
    expect(
      classifyLedgerReference(
        row({
          type: 'TRANSFER_IN',
          reference_id: 'f48bcd62-9dcf-404f-b402-a65a58bf76f5',
          movement_group_id: 'f48bcd62-9dcf-404f-b402-a65a58bf76f5',
        }),
        lookups,
      ),
    ).toEqual({ kind: 'TRANSFER', number: null, document_id: null });
  });

  it('links a customer return to its credit note', () => {
    expect(
      classifyLedgerReference(
        row({ type: 'PURCHASE_RECEIPT', reference_id: 'CN-2026-0026' }),
        lookups,
      ),
    ).toEqual({
      kind: 'CREDIT_NOTE',
      number: 'CN-2026-0026',
      document_id: 'cn-id',
    });
  });

  it('links purchase orders and counts by number', () => {
    expect(
      classifyLedgerReference(
        row({ type: 'PURCHASE_RECEIPT', reference_id: 'PO-2026-0003' }),
        lookups,
      ),
    ).toEqual({
      kind: 'PURCHASE_ORDER',
      number: 'PO-2026-0003',
      document_id: 'po-id',
    });
    expect(
      classifyLedgerReference(row({ reference_id: 'CNT-1' }), lookups),
    ).toEqual({
      kind: 'INVENTORY_COUNT',
      number: 'CNT-1',
      document_id: 'cnt-id',
    });
  });

  it('links stock transfers and work orders by their relation', () => {
    expect(
      classifyLedgerReference(
        row({ stock_transfer: { id: 't1', transfer_number: 'ST-1' } }),
        lookups,
      ),
    ).toEqual({ kind: 'STOCK_TRANSFER', number: 'ST-1', document_id: 't1' });
    expect(
      classifyLedgerReference(
        row({
          type: 'WORKSHOP_CONSUMPTION',
          reference_id: 'WO-CONSUME-x',
          workOrder: { id: 'w1', order_number: 'WO-2026-0001' },
        }),
        lookups,
      ),
    ).toEqual({
      kind: 'WORK_ORDER',
      number: 'WO-2026-0001',
      document_id: 'w1',
    });
  });

  it('links sales issues to their invoice by number', () => {
    expect(
      classifyLedgerReference(
        row({ type: 'SALE_ISSUE', reference_id: 'INV-2026-0007' }),
        lookups,
      ),
    ).toEqual({
      kind: 'INVOICE',
      number: 'INV-2026-0007',
      document_id: 'inv-id',
    });
  });

  it('keeps the delivery note a user typed on a manual receipt', () => {
    expect(
      classifyLedgerReference(
        row({ type: 'PURCHASE_RECEIPT', reference_id: 'LS-4711' }),
        lookups,
      ),
    ).toEqual({ kind: 'DELIVERY_NOTE', number: 'LS-4711', document_id: null });
    expect(
      classifyLedgerReference(
        row({
          type: 'PURCHASE_RECEIPT',
          reference_id: '3f2a9c1e-7b4d-4e86-9a15-c0d2e8b6f471',
        }),
        lookups,
      ).kind,
    ).toBe('OTHER');
  });

  it('links a handover to its order, but not the same number on a receipt (AUT-4530)', () => {
    const classify = (type: LedgerReferenceRow['type']) =>
      classifyLedgerReference(
        row({ type, reference_id: 'LS-2026-000123' }),
        lookups,
      );

    expect(classify('SALE_ISSUE')).toEqual({
      kind: 'SALES_DELIVERY',
      number: 'LS-2026-000123',
      document_id: 'so-id',
    });
    expect(classify('PURCHASE_RECEIPT')).toEqual({
      kind: 'DELIVERY_NOTE',
      number: 'LS-2026-000123',
      document_id: null,
    });
  });

  it('prefers the purchase order over the work order for a reserved receipt', () => {
    expect(
      classifyLedgerReference(
        row({
          type: 'PURCHASE_RECEIPT',
          reference_id: 'PO-2026-0003',
          workOrder: { id: 'w1', order_number: 'WO-2026-0001' },
        }),
        lookups,
      ),
    ).toEqual({
      kind: 'PURCHASE_ORDER',
      number: 'PO-2026-0003',
      document_id: 'po-id',
    });
  });

  it('falls back to OTHER for unknown references', () => {
    expect(
      classifyLedgerReference(row({ reference_id: 'weird' }), lookups).kind,
    ).toBe('OTHER');
  });
});
