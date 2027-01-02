import { describe, expect, it } from 'vitest';
import { recapitulativeRows } from './recapitulative-statement.rows.js';

const document = (
  code: string,
  totalNet: string,
  sign: 1 | -1,
  customerVatId = 'DE123456789',
) => ({
  sign,
  snapshot: {
    total_net: totalNet,
    items: [] as Array<{ net: string; non_revenue?: string }>,
    tax_case: {
      code,
      seller_vat_id: 'ATU12345678',
      customer_vat_id: customerVatId,
    },
    customer: { company_name: 'Muster GmbH', first_name: '', last_name: '' },
  },
});

describe('recapitulativeRows (AUT-3330)', () => {
  it('sums per customer UID and kind, credit notes off and their reversals back on', () => {
    expect(
      recapitulativeRows([
        document('IC_SUPPLY', '100.00', 1),
        document('IC_SUPPLY', '50.00', 1),
        document('REVERSE_CHARGE', '80.00', 1),
        document('IC_SUPPLY', '30.00', -1),
        // A reversed credit note: its snapshot carries the negated amount.
        document('IC_SUPPLY', '-30.00', -1),
      ]),
    ).toEqual([
      expect.objectContaining({ kind: 'SERVICE', netAmount: '80.00' }),
      expect.objectContaining({
        kind: 'SUPPLY',
        netAmount: '150.00',
        customerName: 'Muster GmbH',
      }),
    ]);
  });

  it('leaves out other tax cases, fully credited customers and documents without a snapshot', () => {
    expect(
      recapitulativeRows([
        document('EXPORT', '100.00', 1),
        document('IC_SUPPLY', '100.00', 1),
        document('IC_SUPPLY', '100.00', -1),
        { sign: 1, snapshot: null },
      ]),
    ).toEqual([]);
  });

  it('AUT-4550: leaves money paid for the customer out of invoices, credit notes and reversals', () => {
    const withFee = (
      totalNet: string,
      car: string,
      fee: string,
      sign: 1 | -1,
    ) => {
      const base = document('IC_SUPPLY', totalNet, sign);
      return {
        ...base,
        snapshot: {
          ...base.snapshot,
          items: [{ net: car }, { net: fee, non_revenue: 'PASS_THROUGH' }],
        },
      };
    };
    const invoice = withFee('10180.00', '10000.00', '180.00', 1);
    const creditNote = withFee('1180.00', '1000.00', '180.00', -1);
    // A reversed credit note carries negated amounts.
    const reversal = withFee('-1180.00', '-1000.00', '-180.00', -1);
    const net = (documents: Parameters<typeof recapitulativeRows>[0]) =>
      recapitulativeRows(documents)[0].netAmount;

    expect(net([invoice])).toBe('10000.00');
    expect(net([invoice, creditNote])).toBe('9000.00');
    expect(net([invoice, creditNote, reversal])).toBe('10000.00');
  });
});
