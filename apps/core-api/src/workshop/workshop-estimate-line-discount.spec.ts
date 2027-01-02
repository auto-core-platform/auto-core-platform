import { describe, expect, it } from 'vitest';
import { atEstimatePricing } from '../invoices/line-tax-rate.spec.support.js';
import { DiscountType, Prisma, WorkshopLineItemType } from '@prisma/client';
import { calculateInvoiceTotals } from '../invoices/invoice-creation.helpers.js';
import { projectPublicEstimate } from './public-estimate-approval/public-estimate-approval.projection.js';
import {
  buildWorkshopEstimateLines,
  buildWorkshopEstimateTotals,
  type EstimateSourceLine,
} from './workshop-estimate-lines.helpers.js';
import { estimateLineValues } from './workshop-estimate-pdf.content.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';

const D = (value: string) => new Prisma.Decimal(value);

function source(
  id: string,
  unitPrice: string,
  discount: [DiscountType, string],
  grossUnitPrice: string | null = null,
): EstimateSourceLine {
  return {
    id,
    type: WorkshopLineItemType.LABOR,
    item_no: id,
    description: id,
    quantity: D('1'),
    unit_price: D(unitPrice),
    gross_unit_price: grossUnitPrice ? D(grossUnitPrice) : null,
    tax_rate: null,
    part_execution_status: null,
    package_version_id: null,
    line_discount_type: discount[0],
    line_discount_value: D(discount[1]),
  };
}

const lines = (sources: EstimateSourceLine[]) =>
  buildWorkshopEstimateLines(sources, atEstimatePricing());

const publicLine = (line: unknown, priceDisplay: string) =>
  projectPublicEstimate({
    document: { price_display: priceDisplay },
    seller: {},
    customer: {},
    vehicle: {},
    order: {},
    lines: [line],
    totals: {},
    legal: {},
  } as unknown as WorkshopEstimateSnapshot).lines[0];

describe('estimate with a line discount (AUT-3889)', () => {
  it('names percent and amount on the KVA and the customer page', () => {
    const [line] = lines([
      source('a', '323.90', [DiscountType.PERCENTAGE, '10']),
    ]);

    expect(line).toMatchObject({
      discount_percent: '10.00',
      discount_net: '32.39',
      discount_gross: '38.87',
    });
    expect(estimateLineValues(line, false, null).description).toBe(
      'a\nRabatt 10 % −32,39 €',
    );
    expect(estimateLineValues(line, true, null).description).toContain(
      '−38,87 €',
    );
    expect(publicLine(line, 'NET_WITH_VAT')).toMatchObject({
      discount_percent: '10.00',
      discount_amount: '32.39',
    });
    expect(publicLine(line, 'GROSS')).toMatchObject({
      discount_amount: '38.87',
    });
  });

  it('shows a EUR discount without a percent', () => {
    const [line] = lines([
      source('a', '100', [DiscountType.FLAT_AMOUNT, '25']),
    ]);

    expect(line).not.toHaveProperty('discount_percent');
    expect(line).toMatchObject({ net: '75.00', discount_net: '25.00' });
    expect(estimateLineValues(line, false, null).description).toBe(
      'a\nRabatt −25,00 €',
    );
  });

  it('takes a EUR discount net off a gross-priced line and matches the invoice', () => {
    const sources = [
      source('fee', '8.33', [DiscountType.FLAT_AMOUNT, '1'], '9.99'),
    ];
    const [line] = lines(sources);
    const totals = buildWorkshopEstimateTotals(lines(sources));
    const invoice = calculateInvoiceTotals(
      sources.map((item) => ({ ...item, tax_rate: 20 })),
    );

    // 9.99 - (1.00 + 0.20 VAT)
    expect(line).toMatchObject({ gross: '8.79', discount_gross: '1.20' });
    expect(totals.total_gross).toBe('8.79');
    expect(invoice.totalGross.toFixed(2)).toBe('8.79');
  });
});
