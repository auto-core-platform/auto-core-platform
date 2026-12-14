import { Prisma, ShopSuppliesBase, WorkshopLineItemType } from '@prisma/client';
import { escapeHtml } from '../common/pdf/pdf-layout.js';
import { calculateInvoiceTotals } from '../invoices/invoice-creation.helpers.js';
import { computeStandardInvoiceBilledLineAmounts } from '../invoices/invoice-snapshot-v2.js';
import { withShopSupplies } from '../invoices/shop-supplies.helpers.js';
import {
  buildWorkshopEstimateLines,
  buildWorkshopEstimateTotals,
  type EstimateSourceLine,
} from './workshop-estimate-lines.helpers.js';
import { buildWorkshopEstimateHtmlDocument } from './workshop-estimate-pdf.layout.js';
import { buildEstimateSnapshot } from './workshop-estimate.spec.support.js';

const D = (value: string) => new Prisma.Decimal(value);

function source(
  id: string,
  type: WorkshopLineItemType,
  quantity: string,
  unitPrice: string,
  grossUnitPrice: string | null = null,
): EstimateSourceLine {
  return {
    id,
    type,
    item_no: id,
    description: id,
    quantity: D(quantity),
    unit_price: D(unitPrice),
    gross_unit_price: grossUnitPrice ? D(grossUnitPrice) : null,
    part_execution_status: null,
    package_version_id: null,
  };
}

/** KV-2026-0006 of the QA run: LABOR 2 x 89,99, PART 3 x 12,35, FEE gross 9,99. */
const QA_LINES = [
  source('labor', WorkshopLineItemType.LABOR, '2', '89.99'),
  source('part', WorkshopLineItemType.PART, '3', '12.35'),
  source('fee', WorkshopLineItemType.FEE, '1', '8.33', '9.99'),
];

function invoiceTotalsFor(sources: EstimateSourceLine[], withSupplies = false) {
  const items = sources.map((line) => ({
    id: line.id,
    quantity: line.quantity,
    unit_price: line.unit_price,
    gross_unit_price: line.gross_unit_price,
    type: line.type,
  }));
  const supplies = withSupplies
    ? withShopSupplies(items, {
        percent: D('5'),
        base: ShopSuppliesBase.BOTH,
        cap_net: null,
        revenue_group: null,
      })
    : items;
  return calculateInvoiceTotals(supplies);
}

describe('estimate and invoice calculate the same amounts (AUT-2528)', () => {
  it('shows the gross price of a FEE line like the invoice: 9,99 and not 10,00', () => {
    const [, , fee] = buildWorkshopEstimateLines(QA_LINES);
    expect(fee.gross).toBe('9.99');
    expect(fee.gross_unit_price).toBe('9.99');
    expect(fee.net).toBe('8.33');
  });

  it('gives the same net, VAT and gross as the invoice for the QA lines', () => {
    const totals = buildWorkshopEstimateTotals(
      buildWorkshopEstimateLines(QA_LINES),
    );
    const invoice = invoiceTotalsFor(QA_LINES);
    expect(totals.total_net).toBe(invoice.totalNet.toFixed(2));
    expect(totals.total_tax).toBe(invoice.totalTax.toFixed(2));
    expect(totals.total_gross).toBe(invoice.totalGross.toFixed(2));
    expect(totals.total_gross).toBe('270.42');
  });

  it('gives every line the same net as the invoice line, and the same tax where no gross price is set', () => {
    const lines = buildWorkshopEstimateLines(QA_LINES);
    const invoiceLines = computeStandardInvoiceBilledLineAmounts(
      QA_LINES.map((line) => ({
        id: line.id,
        quantity: line.quantity,
        unitPrice: line.unit_price,
        grossUnitPrice: line.gross_unit_price ?? null,
        taxRate: D('20'),
        lineDiscountType: null,
        lineDiscountValue: null,
      })),
      null,
      null,
    );
    for (const line of lines) {
      const onInvoice = invoiceLines.get(line.source_line_id);
      expect(line.net).toBe(onInvoice?.net.toFixed(2));
      if (!line.gross_unit_price) {
        expect(line.tax).toBe(onInvoice?.tax.toFixed(2));
        expect(line.gross).toBe(onInvoice?.net.add(onInvoice.tax).toFixed(2));
      }
    }
    // A gross-priced line shows its gross price (AUT-2528 scenario 1); the invoice's net + VAT of that line is 10,00,
    // and the document rounding row carries the difference on both documents.
    const fee = lines[2];
    expect(fee.gross).toBe('9.99');
    expect(
      invoiceLines
        .get('fee')
        ?.net.add(invoiceLines.get('fee')?.tax ?? 0)
        .toFixed(2),
    ).toBe('10.00');
  });

  it('shown lines plus the rounding row add up to the total (270,43 vs 270,44 case)', () => {
    const lines = buildWorkshopEstimateLines(QA_LINES);
    const totals = buildWorkshopEstimateTotals(lines);
    expect(lines.map((line) => line.gross)).toEqual([
      '215.98',
      '44.46',
      '9.99',
    ]);
    const shown = lines.reduce((sum, line) => sum.add(line.gross), D('0'));
    expect(shown.add(totals.rounding_amount ?? '0').toFixed(2)).toBe(
      totals.total_gross,
    );
    expect(totals.rounding_amount).toBe('-0.01');
  });

  it('prices a line without gross price from the net price, like the invoice', () => {
    const plain = [source('p', WorkshopLineItemType.PART, '3', '12.35')];
    const lines = buildWorkshopEstimateLines(plain);
    const totals = buildWorkshopEstimateTotals(lines);
    expect(lines[0]).toMatchObject({
      net: '37.05',
      tax: '7.41',
      gross: '44.46',
    });
    expect(totals.rounding_amount).toBeUndefined();
    expect(totals.total_gross).toBe(
      invoiceTotalsFor(plain).totalGross.toFixed(2),
    );
  });

  it('adds shop supplies as its own line and matches the invoice total', () => {
    const settings = {
      percent: D('5'),
      base: ShopSuppliesBase.BOTH,
      cap_net: null,
      revenue_group: null,
    };
    const lines = buildWorkshopEstimateLines(QA_LINES, undefined, settings);
    expect(lines).toHaveLength(4);
    expect(lines[3]).toMatchObject({
      description: 'Kleinmaterial',
      net: '10.85',
    });
    expect(buildWorkshopEstimateTotals(lines).total_gross).toBe(
      invoiceTotalsFor(QA_LINES, true).totalGross.toFixed(2),
    );
  });

  it.each([
    ['0.01', '0.01'],
    ['0.05', '0.06'],
    ['0.99', '1.19'],
    ['1.67', '2.00'],
  ])(
    'matches the invoice at a rounding edge: net %s, gross %s',
    (net, gross) => {
      const edge = [source('e', WorkshopLineItemType.FEE, '3', net, gross)];
      const totals = buildWorkshopEstimateTotals(
        buildWorkshopEstimateLines(edge),
      );
      expect(totals.total_gross).toBe(
        invoiceTotalsFor(edge).totalGross.toFixed(2),
      );
      expect(totals.total_net).toBe(invoiceTotalsFor(edge).totalNet.toFixed(2));
    },
  );

  it('never shows a different total than the invoice for mixed quantities (negative check)', () => {
    const mixed = [
      source('a', WorkshopLineItemType.LABOR, '1.5', '77.77'),
      source('b', WorkshopLineItemType.PART, '7', '3.33', '4.00'),
      source('c', WorkshopLineItemType.PART, '2', '0.17'),
    ];
    const lines = buildWorkshopEstimateLines(mixed);
    const totals = buildWorkshopEstimateTotals(lines);
    expect(totals.total_gross).toBe(
      invoiceTotalsFor(mixed).totalGross.toFixed(2),
    );
    const shown = lines.reduce((sum, line) => sum.add(line.gross), D('0'));
    expect(shown.add(totals.rounding_amount ?? '0').toFixed(2)).toBe(
      totals.total_gross,
    );
  });

  it('keeps net + VAT + rounding = total and the invoice rounding for net-only lines (no rounding row)', () => {
    const netOnly = [
      source('l', WorkshopLineItemType.LABOR, '1', '89.99'),
      source('p1', WorkshopLineItemType.PART, '1', '12.35'),
      source('p2', WorkshopLineItemType.PART, '1', '3.33'),
    ];
    const lines = buildWorkshopEstimateLines(netOnly);
    const totals = buildWorkshopEstimateTotals(lines);
    const invoice = invoiceTotalsFor(netOnly);
    expect(totals.total_gross).toBe('126.80');
    expect(totals.rounding_amount).toBeUndefined();
    expect((invoice.roundingAmount ?? D('0')).toFixed(2)).toBe('0.00');
    const shown = lines.reduce((sum, line) => sum.add(line.gross), D('0'));
    expect(shown.toFixed(2)).toBe(totals.total_gross);
  });

  it.each([
    ['QA lines', QA_LINES],
    [
      'mixed',
      [
        source('a', WorkshopLineItemType.LABOR, '1.5', '77.77'),
        source('b', WorkshopLineItemType.PART, '7', '3.33', '4.00'),
        source('c', WorkshopLineItemType.PART, '2', '0.17'),
      ],
    ],
    [
      'net only',
      [
        source('a', WorkshopLineItemType.LABOR, '1', '89.99'),
        source('b', WorkshopLineItemType.PART, '1', '12.35'),
        source('c', WorkshopLineItemType.PART, '1', '3.33'),
      ],
    ],
  ])(
    'the totals block adds up and uses the invoice rounding: %s',
    (_name, sources) => {
      const lines = buildWorkshopEstimateLines(sources);
      const totals = buildWorkshopEstimateTotals(lines);
      const invoice = invoiceTotalsFor(sources);
      const rounding = D(totals.rounding_amount ?? '0');
      expect(rounding.toFixed(2)).toBe((invoice.roundingAmount ?? D('0')).toFixed(2));
      expect(
        D(totals.total_net).add(totals.total_tax).add(rounding).toFixed(2),
      ).toBe(totals.total_gross);
      const shown = lines.reduce((sum, line) => sum.add(line.gross), D('0'));
      expect(shown.add(rounding).toFixed(2)).toBe(totals.total_gross);
    },
  );

  it('lets the only line take the cent when every line is gross-priced, so lines + rounding still add up', () => {
    const only = [source('fee', WorkshopLineItemType.FEE, '1', '8.33', '9.99')];
    const lines = buildWorkshopEstimateLines(only);
    const totals = buildWorkshopEstimateTotals(lines);
    expect(totals.total_gross).toBe('9.99');
    expect(totals.rounding_amount).toBe('-0.01');
    expect(lines[0].gross).toBe('10.00');
  });

  it('prints the same amounts in the PDF as the preview: gross line 9,99 and a rounding row', () => {
    const lines = buildWorkshopEstimateLines(QA_LINES);
    const totals = buildWorkshopEstimateTotals(lines);
    const html = buildWorkshopEstimateHtmlDocument(
      buildEstimateSnapshot({ lines, totals }),
      '',
      escapeHtml,
    );
    expect(html).toContain('9,99');
    expect(html).not.toContain('10,00');
    expect(html).toContain('<span>Rundung</span><span>-0,01');
    expect(html).toContain('270,42');
  });
});
