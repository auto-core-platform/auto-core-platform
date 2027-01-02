import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  computeBadDebtTax,
  computeRecoveryTax,
  type BadDebtInvoice,
} from './bad-debt-tax.js';
import type { WriteOffTax, WriteOffTaxLine } from './write-off-tax.js';

type Rate = { rate: string; gross: string; tax: string; core_tax?: string };

const money = (value: string) => new Prisma.Decimal(value);

function invoice(
  breakdown: Rate[],
  options: {
    margin?: { tax_rate: string; margin_tax: string };
    creditNotes?: Rate[][];
    standing?: WriteOffTaxLine[];
  } = {},
): BadDebtInvoice {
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
      items: [{ id: 'line', gross: '0.00' }],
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
    standing: options.standing ?? [],
  };
}

const fixed = (result: WriteOffTax | null) =>
  result && {
    net: result.net.toFixed(2),
    tax: result.tax.toFixed(2),
    lines: result.lines.map(({ rate, gross, tax }) => ({ rate, gross, tax })),
  };

const writeOff = (amount: string, source: BadDebtInvoice) =>
  computeBadDebtTax(money(amount), source)!;

const sum = (results: WriteOffTax[], key: 'net' | 'tax') =>
  results
    .reduce((total, result) => total.plus(result[key]), money('0'))
    .toFixed(2);

const AT_1200: Rate[] = [{ rate: '20.00', gross: '1200.00', tax: '200.00' }];
const MIXED: Rate[] = [
  { rate: '10.00', gross: '110.00', tax: '10.00' },
  { rate: '20.00', gross: '240.00', tax: '40.00' },
];

describe('computeBadDebtTax (AUT-4237)', () => {
  it('splits an Austrian 1200 into 1000 loss and 200 VAT', () => {
    expect(fixed(writeOff('1200.00', invoice(AT_1200)))).toEqual({
      net: '1000.00',
      tax: '200.00',
      lines: [{ rate: '20.00', gross: '1200.00', tax: '200.00' }],
    });
  });

  it('adds partial amounts up to exactly the VAT of the invoice', () => {
    const source = invoice([{ rate: '20.00', gross: '100.00', tax: '16.67' }]);
    const parts: WriteOffTax[] = [];
    for (const amount of ['33.33', '33.33', '33.34']) {
      const part = writeOff(amount, source);
      parts.push(part);
      source.standing.push(...part.lines);
    }
    expect(sum(parts, 'tax')).toBe('16.67');
    expect(sum(parts, 'net')).toBe('83.33');
    expect(computeBadDebtTax(money('0.01'), source)).toBeNull();
  });

  it('splits mixed rates by their gross and takes exactly their VAT in full', () => {
    expect(fixed(writeOff('175.00', invoice(MIXED)))).toMatchObject({
      net: '150.00',
      tax: '25.00',
      lines: [
        { rate: '20.00', gross: '120.00', tax: '20.00' },
        { rate: '10.00', gross: '55.00', tax: '5.00' },
      ],
    });
    expect(fixed(writeOff('350.00', invoice(MIXED)))).toMatchObject({
      net: '300.00',
      tax: '50.00',
    });
  });

  it('corrects only what a credit note left invoiced', () => {
    const source = invoice(MIXED, {
      creditNotes: [[{ rate: '10.00', gross: '110.00', tax: '10.00' }]],
    });
    expect(fixed(writeOff('240.00', source))).toEqual({
      net: '200.00',
      tax: '40.00',
      lines: [{ rate: '20.00', gross: '240.00', tax: '40.00' }],
    });
  });

  it('takes the VAT on a core charge along pro rata', () => {
    const source = invoice([
      { rate: '19.00', gross: '188.00', tax: '38.00', core_tax: '9.50' },
    ]);
    expect(fixed(writeOff('94.00', source))).toMatchObject({ tax: '19.00' });
    expect(fixed(writeOff('188.00', source))).toMatchObject({
      net: '150.00',
      tax: '38.00',
    });
  });

  it('corrects only the margin VAT of a margin car, the margin lost first', () => {
    const source = invoice([{ rate: '0.00', gross: '12000.00', tax: '0.00' }], {
      margin: { tax_rate: '20.00', margin_tax: '200.00' },
    });
    const first = writeOff('600.00', source);
    expect(fixed(first)).toMatchObject({ net: '500.00', tax: '100.00' });
    source.standing.push(...first.lines);
    // 1200 gross of margin is used up after another 600; what follows is purchase price without VAT.
    const second = writeOff('5000.00', source);
    expect(fixed(second)).toMatchObject({ net: '4900.00', tax: '100.00' });
    source.standing.push(...second.lines);
    expect(fixed(writeOff('1000.00', source))).toMatchObject({
      net: '1000.00',
      tax: '0.00',
    });
  });

  it('has no answer without VAT facts', () => {
    const source = { ...invoice(AT_1200), snapshot: null };
    expect(computeBadDebtTax(money('10.00'), source)).toBeNull();
  });
});

describe('computeRecoveryTax (AUT-4237)', () => {
  it('books the VAT again pro rata, as negative lines', () => {
    const { lines } = writeOff('1200.00', invoice(AT_1200));
    expect(fixed(computeRecoveryTax(money('600.00'), lines))).toEqual({
      net: '-500.00',
      tax: '-100.00',
      lines: [{ rate: '20.00', gross: '-600.00', tax: '-100.00' }],
    });
  });

  it('restores the VAT exactly over several payments up to full recovery', () => {
    const standing = [...writeOff('100.00', invoice(MIXED)).lines];
    const written = standing.reduce(
      (total, line) => total.plus(line.tax),
      money('0'),
    );
    const recoveries: WriteOffTax[] = [];
    for (const amount of ['33.33', '33.33', '33.34']) {
      const recovery = computeRecoveryTax(money(amount), standing);
      recoveries.push(recovery);
      standing.push(...recovery.lines);
    }
    expect(sum(recoveries, 'tax')).toBe(written.negated().toFixed(2));
    expect(sum(recoveries, 'net')).toBe(
      money('100.00').minus(written).negated().toFixed(2),
    );
  });

  it('brings no margin VAT back while the recovery covers only purchase price', () => {
    const source = invoice([{ rate: '0.00', gross: '12000.00', tax: '0.00' }], {
      margin: { tax_rate: '20.00', margin_tax: '200.00' },
    });
    const standing = [...writeOff('6000.00', source).lines];
    // The rest still written off (1200 and more) still holds the whole margin.
    const early = computeRecoveryTax(money('4800.00'), standing);
    expect(fixed(early)).toMatchObject({ net: '-4800.00', tax: '0.00' });
    standing.push(...early.lines);
    const late = computeRecoveryTax(money('1200.00'), standing);
    expect(fixed(late)).toMatchObject({ net: '-1000.00', tax: '-200.00' });
  });
});
