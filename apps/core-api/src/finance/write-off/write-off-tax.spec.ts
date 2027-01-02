import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  collectiveLine,
  prepareCollective,
} from '../../invoices/collective/collective-invoice.spec.support.js';
import {
  computeWriteOffTax,
  fillMissingAllocations,
  type WriteOffInvoice,
} from './write-off-tax.js';

type Rate = { rate: string; gross: string };

const allocation = (taxRate: string, revenueAccount: string) => ({
  revenueAccount,
  debtorAccount: '10000',
  taxMode: 'STANDARD',
  taxRate,
  countryIso: 'AT',
});

function invoice(
  breakdown: Rate[],
  options: {
    margin?: { tax_rate: string; margin_tax: string };
    creditNotes?: Rate[][];
  } = {},
): WriteOffInvoice {
  return {
    snapshot: {
      schema_version: 2,
      document_kind: 'INVOICE',
      site_id: 'site',
      legal_entity_id: 'entity',
      currency: 'EUR',
      seller: { name: 'Seller' },
      tax_mode: options.margin ? 'MARGIN_SCHEME' : 'STANDARD',
      margin: options.margin,
      items: breakdown.map(({ rate, gross }, index) => ({
        id: `line-${index}`,
        gross,
        accounting_allocation: allocation(rate, `40${index}0`),
      })),
      tax_breakdown: breakdown,
      total_net: '0.00',
      total_tax: '0.00',
      total_gross: '0.00',
      snapshot_created_at: new Date().toISOString(),
    },
    items: [],
    credit_notes: (options.creditNotes ?? []).map((taxBreakdown) => ({
      snapshot: {
        schema_version: 2,
        document_kind: 'CREDIT_NOTE',
        tax_breakdown: taxBreakdown,
      },
    })),
  };
}

const compute = (amount: string, source: WriteOffInvoice) => {
  const result = computeWriteOffTax(new Prisma.Decimal(amount), source);
  return (
    result && {
      net: result.net.toFixed(2),
      tax: result.tax.toFixed(2),
      lines: result.lines.map(({ rate, gross, tax, margin }) => ({
        rate,
        gross,
        tax,
        margin,
      })),
    }
  );
};

describe('computeWriteOffTax (AUT-2915)', () => {
  it('leaves only the margin VAT an earlier price reduction has not taken back', () => {
    const source = invoice([{ rate: '0.00', gross: '1000.00' }], {
      margin: { tax_rate: '20.00', margin_tax: '10.00' },
    });
    source.credit_notes = [{ snapshot: { margin: { margin_tax: '7.00' } } }];
    expect(compute('51.30', source)).toMatchObject({
      tax: '3.00',
      net: '48.30',
    });
  });

  it('splits 51.30 of an Austrian 20 % invoice into 42.75 net and 8.55 VAT', () => {
    const result = compute(
      '51.30',
      invoice([{ rate: '20.00', gross: '2565.12' }]),
    );
    expect(result).toMatchObject({ net: '42.75', tax: '8.55' });
  });

  it('splits by gross share and puts the rounding rest on the largest amount', () => {
    const result = compute(
      '10.00',
      invoice([
        { rate: '10.00', gross: '100.00' },
        { rate: '20.00', gross: '200.00' },
      ]),
    );
    expect(result?.lines).toEqual([
      { rate: '20.00', gross: '6.67', tax: '1.11', margin: false },
      { rate: '10.00', gross: '3.33', tax: '0.30', margin: false },
    ]);
    expect(result).toMatchObject({ net: '8.59', tax: '1.41' });
  });

  it('splits only what is still invoiced after finalized credit notes', () => {
    const result = compute(
      '5.00',
      invoice(
        [
          { rate: '10.00', gross: '100.00' },
          { rate: '20.00', gross: '200.00' },
        ],
        { creditNotes: [[{ rate: '10.00', gross: '100.00' }]] },
      ),
    );
    expect(result?.lines).toEqual([
      { rate: '20.00', gross: '5.00', tax: '0.83', margin: false },
    ]);
  });

  it.each([
    ['AT', '20.00', '60.00', '10.00'],
    ['DE', '19.00', '119.00', '19.00'],
  ])(
    'takes the VAT out of a margin-scheme rest (%s)',
    (_country, rate, amount, tax) => {
      const result = compute(
        amount,
        invoice([{ rate: '0.00', gross: '12000.00' }], {
          margin: { tax_rate: rate, margin_tax: '500.00' },
        }),
      );
      expect(result).toMatchObject({ tax, lines: [{ margin: true }] });
    },
  );

  it('never takes more margin VAT than the invoice carries', () => {
    const result = compute(
      '60.00',
      invoice([{ rate: '0.00', gross: '12000.00' }], {
        margin: { tax_rate: '20.00', margin_tax: '4.00' },
      }),
    );
    expect(result).toMatchObject({ net: '56.00', tax: '4.00' });
  });

  it('lowers only revenue on a tax-free invoice', () => {
    const result = compute(
      '20.00',
      invoice([{ rate: '0.00', gross: '900.00' }]),
    );
    expect(result).toMatchObject({ net: '20.00', tax: '0.00' });
  });

  it('AUT-4541: takes the VAT and the account from a collective invoice', async () => {
    const { snapshot } = await prepareCollective({
      lines: ['1', '2', '3'].map((id) => collectiveLine(id, '1', '0.33')),
    });
    const source: WriteOffInvoice = { snapshot, items: [], credit_notes: [] };

    expect(compute('1.19', source)).toMatchObject({ net: '0.99', tax: '0.20' });
    const lines = computeWriteOffTax(new Prisma.Decimal('1.19'), source)?.lines;
    expect(lines).toMatchObject([{ allocation: { revenueAccount: '8400' } }]);
    const withoutAccount = (lines ?? []).map((line) => ({
      ...line,
      allocation: null,
    }));
    expect(fillMissingAllocations(withoutAccount, source)).toEqual(lines);
  });

  it('has no answer without frozen VAT facts', () => {
    expect(
      compute('5.00', { snapshot: null, items: [], credit_notes: [] }),
    ).toBeNull();
  });
});
