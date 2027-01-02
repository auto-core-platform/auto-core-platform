import { describe, expect, it } from 'vitest';
import { Prisma, CreditNoteStatus } from '@prisma/client';
import { computeInvoiceBalance } from '../finance/receivables/invoice-balance.js';
import { buildCreditRows } from '../finance/accounting-export/accounting-export-booking-rows.js';
import type { InvoiceSnapshotV2 } from '../invoices/invoice-snapshot-v2.js';
import { allocateCreditLineAmounts } from './credit-note-allocation.js';
import {
  applyOriginalLineSigns,
  buildCreditNoteLineSnapshot,
  buildCreditNoteSnapshot,
  extractOriginalLineSnapshots,
} from './credit-note-snapshot.js';
import { toRenderableCreditNoteSnapshot } from './credit-note-snapshot-render.adapter.js';

const allocation = {
  revenueAccount: '4000',
  debtorAccount: '2000',
  taxMode: 'STANDARD',
  taxRate: '20',
  countryIso: 'AT',
  taxTreatment: 'standard',
};

function line(id: string, net: string, tax: string, gross: string) {
  return {
    id,
    description: id,
    quantity: '1.000',
    unit_price: net,
    tax_rate: '20.00',
    line_discount_type: null,
    line_discount_value: null,
    net,
    tax,
    gross,
    revenue_group_name: null,
    accounting_allocation: allocation,
  };
}

/** RE-2026-0080 credited in full: alternator 300.00 and deposit return -50.00 -> 250.00 net / 300.00 gross. */
const original = {
  schema_version: 2,
  document_kind: 'INVOICE',
  vat_calculation: 'PER_RATE',
  tax_mode: 'STANDARD',
  date: '2026-09-21',
  due_date: '2026-10-05',
  items: [
    line('alternator', '300.00', '60.00', '360.00'),
    line('deposit', '-50.00', '-10.00', '-60.00'),
  ],
  tax_breakdown: [
    { rate: '20.00', net: '250.00', tax: '50.00', gross: '300.00' },
  ],
  total_net: '250.00',
  total_tax: '50.00',
  total_gross: '300.00',
  customer: {},
  seller: {},
  vehicle: null,
  payment_terms: { days: 14, text: '14' },
  notes: null,
} as unknown as InvoiceSnapshotV2;

function fullCreditSnapshot() {
  const lines = extractOriginalLineSnapshots(original).map((originalLine) => {
    const snapshotItem = original.items.find((i) => i.id === originalLine.id)!;
    const amounts = allocateCreditLineAmounts({
      original: originalLine,
      creditQuantity: originalLine.quantity,
      priorCredits: [],
    });
    return buildCreditNoteLineSnapshot({
      originalItemId: originalLine.id,
      originalSnapshotItem: snapshotItem,
      ...applyOriginalLineSigns(snapshotItem, amounts),
    });
  });
  return buildCreditNoteSnapshot({
    originalSnapshot: original,
    originalInvoiceId: 'inv-1',
    originalInvoiceNumber: 'RE-2026-0080',
    originalInvoiceDate: new Date('2026-09-21'),
    reason: 'Rückgabe',
    creditDate: new Date('2026-09-22T00:00:00Z'),
    isFullCredit: true,
    lineSnapshots: lines,
    committedAt: new Date('2026-09-22T10:00:00Z'),
  });
}

describe('credit with a negative line: PDF, open item and export agree (AUT-2943)', () => {
  const snapshot = fullCreditSnapshot();

  it('stores 250.00 / 50.00 / 300.00 with the signed negative line', () => {
    expect(snapshot.total_net).toBe('250.00');
    expect(snapshot.total_gross).toBe('300.00');
    expect(snapshot.items.map((i) => i.gross)).toEqual(['360.00', '-60.00']);
  });

  it('PDF render adapter carries the same totals and signed lines', () => {
    const renderable = toRenderableCreditNoteSnapshot(
      snapshot,
      'CN-1',
      'cn-1',
    )!;
    expect(renderable.total_net).toBe('250.00');
    expect(renderable.total_gross).toBe('300.00');
    expect(renderable.items.map((i) => i.line_total)).toEqual([
      '300.00',
      '-50.00',
    ]);
  });

  it('open item: the credit settles the 300.00 invoice to 0.00 outstanding', () => {
    const balance = computeInvoiceBalance({
      total_gross: '300.00',
      credit_notes: [
        {
          status: CreditNoteStatus.FINALIZED,
          total_gross: snapshot.total_gross,
        },
      ],
    });
    expect(balance.credited.toFixed(2)).toBe('300.00');
    expect(balance.outstanding.toFixed(2)).toBe('0.00');
  });

  it('accounting export: credit rows net to 250.00 net / 300.00 gross, the negative line on the opposite side', () => {
    const rows = buildCreditRows(
      { id: 'cn-1', credit_number: 'CN-1', snapshot },
      {} as never,
    );
    // Credits book on H; a reversed negative line (AUT-2942) books positive amounts on S.
    expect(rows.map((r) => [r.polarity, r.gross])).toEqual([
      ['H', '360.00'],
      ['S', '60.00'],
    ]);
    const signed = (key: 'net' | 'gross') =>
      rows
        .reduce(
          (acc, r) => (r.polarity === 'H' ? acc.add(r[key]) : acc.sub(r[key])),
          new Prisma.Decimal(0),
        )
        .toFixed(2);
    expect(signed('net')).toBe('250.00');
    expect(signed('gross')).toBe('300.00');
  });
});
