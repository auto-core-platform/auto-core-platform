import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import type { InvoiceSnapshotV2 } from '../invoices/invoice-snapshot-v2.js';
import {
  allocateCreditLineAmounts,
  computeRemainingLineBalances,
} from './credit-note-allocation.js';
import {
  assertCreditRefundsMoney,
  assertCreditWithinInvoiceTotals,
} from './credit-note-limits.js';
import {
  applyOriginalLineSigns,
  buildCreditNoteLineSnapshot,
  computeCreditNoteTaxSummary,
  extractOriginalLineSnapshots,
  originalLineSigns,
} from './credit-note-snapshot.js';

const d = (value: string) => new Prisma.Decimal(value);

function item(
  id: string,
  net: string,
  tax: string,
  rate = '20.00',
  quantity = '1.000',
) {
  const gross = d(net).add(tax).toFixed(2);
  return {
    id,
    description: id,
    quantity,
    unit_price: net,
    tax_rate: rate,
    line_discount_type: null,
    line_discount_value: null,
    net,
    tax,
    gross,
    revenue_group_name: null,
    accounting_allocation: null,
  };
}

/** RE-2026-0080: alternator 300.00 and deposit return -50.00, both 20 %, gross 300.00. */
const invoice = {
  vat_calculation: 'PER_RATE',
  tax_mode: 'STANDARD',
  items: [
    item('alternator', '300.00', '60.00'),
    item('deposit', '-50.00', '-10.00'),
  ],
  tax_breakdown: [
    { rate: '20.00', net: '250.00', tax: '50.00', gross: '300.00' },
  ],
  total_net: '250.00',
  total_tax: '50.00',
  total_gross: '300.00',
} as unknown as InvoiceSnapshotV2;

/** Credits `quantity` of one line the way the service does and returns its signed line snapshot. */
function creditLine(
  snapshot: InvoiceSnapshotV2,
  id: string,
  quantity: string,
  prior: Parameters<typeof allocateCreditLineAmounts>[0]['priorCredits'] = [],
) {
  const original = extractOriginalLineSnapshots(snapshot).find(
    (line) => line.id === id,
  )!;
  const amounts = allocateCreditLineAmounts({
    original,
    creditQuantity: d(quantity),
    priorCredits: prior,
  });
  const snapshotItem = snapshot.items.find((entry) => entry.id === id)!;
  return buildCreditNoteLineSnapshot({
    originalItemId: id,
    originalSnapshotItem: snapshotItem,
    ...applyOriginalLineSigns(snapshotItem, amounts),
  });
}

function summarize(
  lines: ReturnType<typeof creditLine>[],
  isFullCredit: boolean,
  priorBuckets: Array<{
    rate: string;
    net: string;
    tax: string;
    gross: string;
  }> = [],
) {
  return computeCreditNoteTaxSummary({
    originalSnapshot: invoice,
    lineSnapshots: lines,
    isFullCredit,
    priorCreditTaxBuckets: priorBuckets,
  });
}

describe('credit notes on invoices with a negative line (AUT-2943)', () => {
  it('reads a negative line as magnitudes plus a sign', () => {
    const [positive, negative] = extractOriginalLineSnapshots(invoice);
    expect(positive.net.toFixed(2)).toBe('300.00');
    expect(negative.net.toFixed(2)).toBe('50.00');
    expect(originalLineSigns(invoice.items[1]).money).toBe(-1);
    expect(originalLineSigns(invoice.items[0]).money).toBe(1);
    expect(
      originalLineSigns({ net: '-10.00', gross: '-12.00', quantity: '-1.000' }),
    ).toEqual({
      money: -1,
      quantity: -1,
    });
  });

  it('full credit reverses both lines to exactly 250.00 net / 300.00 gross', () => {
    const lines = [
      creditLine(invoice, 'alternator', '1.000'),
      creditLine(invoice, 'deposit', '1.000'),
    ];
    expect(lines[1].net).toBe('-50.00');
    expect(lines[1].gross).toBe('-60.00');

    const summary = summarize(lines, true);
    expect(summary.totalNet.toFixed(2)).toBe('250.00');
    expect(summary.totalTax.toFixed(2)).toBe('50.00');
    expect(summary.totalGross.toFixed(2)).toBe('300.00');
    expect(() =>
      assertCreditWithinInvoiceTotals({
        originalSnapshot: invoice,
        taxBreakdown: summary.taxBreakdown,
        priorCreditTaxBuckets: [],
      }),
    ).not.toThrow();
  });

  it('refuses crediting only the positive line: 300.00 net is above the 250.00 invoice bucket', () => {
    const lines = [creditLine(invoice, 'alternator', '1.000')];
    const summary = summarize(lines, false);
    expect(() =>
      assertCreditWithinInvoiceTotals({
        originalSnapshot: invoice,
        taxBreakdown: summary.taxBreakdown,
        priorCreditTaxBuckets: [],
      }),
    ).toThrow(/exceeds the invoice amount/);
  });

  it('refuses a second credit once the invoice is fully credited, per VAT rate', () => {
    const full = summarize(
      [
        creditLine(invoice, 'alternator', '1.000'),
        creditLine(invoice, 'deposit', '1.000'),
      ],
      true,
    );
    const again = summarize(
      [creditLine(invoice, 'alternator', '1.000')],
      false,
      full.taxBreakdown,
    );
    expect(() =>
      assertCreditWithinInvoiceTotals({
        originalSnapshot: invoice,
        taxBreakdown: again.taxBreakdown,
        priorCreditTaxBuckets: full.taxBreakdown,
      }),
    ).toThrow(/exceeds the invoice amount/);
  });

  it('refuses a credit that only holds the negative line', () => {
    const lines = [creditLine(invoice, 'deposit', '1.000')];
    const summary = summarize(lines, false);
    expect(summary.totalGross.toFixed(2)).toBe('-60.00');
    expect(() =>
      assertCreditRefundsMoney({
        net: summary.totalNet,
        gross: summary.totalGross,
      }),
    ).toThrow(/negative line cannot be credited on its own/);
  });

  it('keeps the negative line in the remaining balance until it is credited with a positive line', () => {
    const prior = [
      {
        originalItemId: 'alternator',
        quantity: d('1.000'),
        net: d('300.00'),
        tax: d('60.00'),
        gross: d('360.00'),
      },
    ];
    const remaining = computeRemainingLineBalances(
      extractOriginalLineSnapshots(invoice),
      prior,
    );
    expect(remaining.get('alternator')!.quantity.toFixed(3)).toBe('0.000');
    expect(remaining.get('deposit')!.gross.toFixed(2)).toBe('60.00');
  });

  it('caps per VAT rate when the negative line has another rate', () => {
    const mixed = {
      ...invoice,
      items: [
        item('part', '300.00', '60.00', '20.00'),
        item('discount', '-50.00', '-5.00', '10.00'),
      ],
      tax_breakdown: [
        { rate: '10.00', net: '-50.00', tax: '-5.00', gross: '-55.00' },
        { rate: '20.00', net: '300.00', tax: '60.00', gross: '360.00' },
      ],
    } as unknown as InvoiceSnapshotV2;
    const lines = [
      creditLine(mixed, 'part', '1.000'),
      creditLine(mixed, 'discount', '1.000'),
    ];
    const summary = computeCreditNoteTaxSummary({
      originalSnapshot: mixed,
      lineSnapshots: lines,
      isFullCredit: true,
      priorCreditTaxBuckets: [],
    });
    expect(summary.totalNet.toFixed(2)).toBe('250.00');
    expect(summary.totalTax.toFixed(2)).toBe('55.00');
    expect(summary.taxBreakdown.find((b) => b.rate === '10.00')?.tax).toBe(
      '-5.00',
    );
    expect(() =>
      assertCreditWithinInvoiceTotals({
        originalSnapshot: mixed,
        taxBreakdown: summary.taxBreakdown,
        priorCreditTaxBuckets: [],
      }),
    ).not.toThrow();
  });

  it('refuses a positive-only credit when the negative line has another VAT rate (305.00 gross invoice)', () => {
    const mixed = {
      ...invoice,
      items: [
        item('part', '300.00', '60.00', '20.00'),
        item('discount', '-50.00', '-5.00', '10.00'),
      ],
      tax_breakdown: [
        { rate: '10.00', net: '-50.00', tax: '-5.00', gross: '-55.00' },
        { rate: '20.00', net: '300.00', tax: '60.00', gross: '360.00' },
      ],
      total_net: '250.00',
      total_tax: '55.00',
      total_gross: '305.00',
    } as unknown as InvoiceSnapshotV2;
    const summary = computeCreditNoteTaxSummary({
      originalSnapshot: mixed,
      lineSnapshots: [creditLine(mixed, 'part', '1.000')],
      isFullCredit: false,
      priorCreditTaxBuckets: [],
    });
    expect(summary.totalGross.toFixed(2)).toBe('360.00');
    expect(() =>
      assertCreditWithinInvoiceTotals({
        originalSnapshot: mixed,
        taxBreakdown: summary.taxBreakdown,
        priorCreditTaxBuckets: [],
        totals: { net: summary.totalNet, gross: summary.totalGross },
      }),
    ).toThrow(/Include the negative line/);
  });
});
