import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import type { InvoiceSnapshotV2 } from '../invoices/invoice-snapshot-v2.js';
import { allocateCreditLineAmounts } from './credit-note-allocation.js';
import {
  applyOriginalLineSigns,
  buildCreditNoteLineSnapshot,
  buildCreditNoteSnapshot,
  extractOriginalLineSnapshots,
} from './credit-note-snapshot.js';

const account = (revenueAccount: string) => ({
  profileCode: 'ACP-RZL-AT-EUR-1',
  revenueAccount,
});

function line(
  id: string,
  net: string,
  tax: string,
  extra: Record<string, unknown> = {},
) {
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
    gross: new Prisma.Decimal(net).add(tax).toFixed(2),
    revenue_group_name: null,
    accounting_allocation: account('4000'),
    ...extra,
  };
}

const invoice = {
  schema_version: 2,
  document_kind: 'INVOICE',
  vat_calculation: 'PER_RATE',
  tax_mode: 'STANDARD',
  date: '2026-09-21',
  due_date: '2026-10-05',
  items: [
    line('alternator', '300.00', '60.00', { line_kind: 'PART_EXCHANGE' }),
    line('core', '50.00', '10.00', {
      line_kind: 'CORE_CHARGE',
      linked_line_id: 'alternator',
      refund_allocation: account('4090'),
    }),
  ],
  tax_breakdown: [
    { rate: '20.00', net: '350.00', tax: '70.00', gross: '420.00' },
  ],
  total_net: '350.00',
  total_tax: '70.00',
  total_gross: '420.00',
  customer: {},
  seller: {},
  vehicle: null,
  payment_terms: { days: 14, text: '14' },
  notes: null,
} as unknown as InvoiceSnapshotV2;

function creditCore(priorQuantity?: string) {
  const original = extractOriginalLineSnapshots(invoice).find(
    (entry) => entry.id === 'core',
  )!;
  const snapshotItem = invoice.items[1];
  const amounts = allocateCreditLineAmounts({
    original,
    creditQuantity: new Prisma.Decimal(1),
    priorCredits: priorQuantity
      ? [
          {
            originalItemId: 'core',
            quantity: new Prisma.Decimal(priorQuantity),
            net: original.net,
            tax: original.tax,
            gross: original.gross,
          },
        ]
      : [],
  });
  return buildCreditNoteLineSnapshot({
    originalItemId: 'core',
    originalSnapshotItem: snapshotItem,
    ...applyOriginalLineSigns(snapshotItem, amounts),
  });
}

describe('AUT-644 core charge refund', () => {
  const snapshot = buildCreditNoteSnapshot({
    originalSnapshot: invoice,
    originalInvoiceId: 'inv-1',
    originalInvoiceNumber: 'RE-1',
    originalInvoiceDate: new Date('2026-09-21'),
    reason: 'Altteil zurückgegeben',
    creditDate: new Date('2026-09-22T00:00:00Z'),
    isFullCredit: false,
    lineSnapshots: [creditCore()],
    committedAt: new Date('2026-09-22T10:00:00Z'),
  });

  it('is titled as an Altteil return correction, never a Gutschrift', () => {
    expect(snapshot.credit_title).toBe('Rechnungskorrektur – Altteilrückgabe');
    expect(snapshot.original_document.number).toBe('RE-1');
  });

  it('refunds at the original rate, references the original line and books to the refund account', () => {
    expect(snapshot.items).toEqual([
      expect.objectContaining({
        line_kind: 'CORE_REFUND',
        id: 'core',
        tax_rate: '20.00',
        accounting_allocation: account('4090'),
      }),
    ]);
    expect(snapshot.total_gross).toBe('60.00');
  });

  it('books the refund of a tax-free deposit to the account of its tax case', () => {
    const charged = line('core', '50.00', '0.00', {
      line_kind: 'CORE_CHARGE',
      tax_rate: '0.00',
      accounting_allocation: {
        ...account('4200'),
        sourceCategoryKey: 'tax_case:IC_SUPPLY',
      },
    }) as unknown as InvoiceSnapshotV2['items'][number];

    const refunded = buildCreditNoteLineSnapshot({
      originalItemId: 'core',
      originalSnapshotItem: charged,
      quantity: new Prisma.Decimal(1),
      net: new Prisma.Decimal(-50),
      tax: new Prisma.Decimal(0),
      gross: new Prisma.Decimal(-50),
    });

    expect(refunded.line_kind).toBe('CORE_REFUND');
    expect(refunded.accounting_allocation).toEqual(
      charged.accounting_allocation,
    );
  });

  it('cannot refund more than the open charged amount', () => {
    expect(() => creditCore('1.000')).toThrow();
  });
});
