import { describe, expect, it } from 'vitest';
import { buildCreditNoteReversalSnapshot } from './credit-note-reversal.snapshot.js';
import type { CreditNoteSnapshotV2 } from './credit-note-snapshot.js';

const credit = {
  document_kind: 'CREDIT_NOTE',
  credit_title: 'Stornorechnung',
  date: '2026-01-15',
  items: [
    {
      description: 'Labor',
      tax_rate: '20.00',
      quantity: '2.000',
      net: '100.00',
      tax: '20.00',
      gross: '120.00',
    },
    // A discount line of the invoice is credited as a negative line.
    {
      description: 'Discount',
      tax_rate: '20.00',
      quantity: '1.000',
      net: '-10.00',
      tax: '-2.00',
      gross: '-12.00',
    },
  ],
  tax_breakdown: [
    { rate: '20.00', net: '90.00', tax: '18.00', gross: '108.00' },
  ],
  total_net: '90.00',
  total_tax: '18.00',
  total_gross: '108.00',
  rounding_amount: '0.01',
  e_invoice: { profile_code: 'XRECHNUNG_CII_3_0' },
} as unknown as CreditNoteSnapshotV2;

describe('buildCreditNoteReversalSnapshot (AUT-2954)', () => {
  const reversal = buildCreditNoteReversalSnapshot({
    creditSnapshot: credit,
    creditNumber: 'CN-2026-0001',
    reversalDate: '2026-02-01',
    committedAt: new Date('2026-02-01T10:00:00.000Z'),
  });

  it('reverses every amount with the same tax rates', () => {
    expect(
      reversal.items.map((item) => [item.quantity, item.net, item.tax_rate]),
    ).toEqual([
      ['-2.000', '-100.00', '20.00'],
      ['-1.000', '10.00', '20.00'],
    ]);
    expect(reversal.tax_breakdown).toEqual([
      { rate: '20.00', net: '-90.00', tax: '-18.00', gross: '-108.00' },
    ]);
    expect(reversal).toMatchObject({
      total_net: '-90.00',
      total_tax: '-18.00',
      total_gross: '-108.00',
      rounding_amount: '-0.01',
    });
  });

  it('carries its own date and title and refers to the credit note, which stays untouched', () => {
    expect(reversal).toMatchObject({
      credit_title: 'Storno der Gutschrift',
      date: '2026-02-01',
      reversed_credit_note: { number: 'CN-2026-0001', date: '2026-01-15' },
    });
    expect(credit.total_gross).toBe('108.00');
    expect(reversal).not.toHaveProperty('e_invoice');
  });

  it('reverses the margin VAT of a margin-scheme note', () => {
    const margin = {
      cost_basis: '100.00',
      margin_tax: '5.00',
      tax_rate: '20.00',
      calculation_profile: 'vehicle-margin-v2',
    };

    const result = buildCreditNoteReversalSnapshot({
      creditSnapshot: { ...credit, margin },
      creditNumber: 'CN-2026-0001',
      reversalDate: '2026-02-01',
      committedAt: new Date('2026-02-01T10:00:00.000Z'),
    });

    expect(result.margin).toEqual({ ...margin, margin_tax: '-5.00' });
  });
});
