import { describe, expect, it } from 'vitest';
import { atEstimatePricing } from '../invoices/line-tax-rate.spec.support.js';
import {
  CostBearer,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import {
  buildWorkshopEstimateLines,
  buildWorkshopEstimateTotals,
  collectEstimateSourceLines,
  collectEstimateCustomerSendBlockers,
  type EstimateSourceLine,
} from './workshop-estimate-lines.helpers.js';

const labor = (
  id: string,
  quantity: string,
  unitPrice: string,
): EstimateSourceLine => ({
  id,
  type: WorkshopLineItemType.LABOR,
  item_no: 'LAB-OIL',
  description: 'Ölwechsel',
  quantity: new Prisma.Decimal(quantity),
  package_version_id: null,
  line_discount_type: null,
  line_discount_value: null,
  unit_price: new Prisma.Decimal(unitPrice),
  tax_rate: null,
  part_execution_status: null,
});

describe('workshop estimate lines', () => {
  it('drops cancelled part lines and keeps every other line in task order', () => {
    const tasks = [
      {
        line_items: [
          labor('line-1', '2', '90'),
          {
            ...labor('line-2', '1', '40'),
            type: WorkshopLineItemType.PART,
            part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
          },
        ],
      },
      {
        line_items: [
          {
            ...labor('line-3', '1', '25'),
            type: WorkshopLineItemType.PART,
            part_execution_status: WorkshopPartLineExecutionStatus.CONSUMED,
          },
        ],
      },
    ];

    expect(collectEstimateSourceLines(tasks).map((line) => line.id)).toEqual([
      'line-1',
      'line-3',
    ]);
  });

  it('prices labor at quantity times hourly rate with VAT on top', () => {
    const [line] = buildWorkshopEstimateLines(
      [labor('line-1', '2', '90')],
      atEstimatePricing(),
    );

    expect(line).toEqual({
      source_line_id: 'line-1',
      type: WorkshopLineItemType.LABOR,
      item_no: 'LAB-OIL',
      description: 'Ölwechsel',
      quantity: '2.000',
      unit_price: '90.00',
      tax_rate: '20.00',
      net: '180.00',
      tax: '36.00',
      gross: '216.00',
    });
  });

  it('shows the customer only the customer share (warranty/internal left out, goodwill cut)', () => {
    const base = {
      type: WorkshopLineItemType.LABOR,
      item_no: 'L',
      tax_rate: null,
      part_execution_status: null,
      package_version_id: null,
      line_discount_type: null,
      line_discount_value: null,
      unit_price: new Prisma.Decimal(100),
    };
    const lines = collectEstimateSourceLines([
      {
        cost_bearer: CostBearer.CUSTOMER,
        line_items: [
          {
            ...base,
            id: 'own',
            description: 'own',
            quantity: new Prisma.Decimal(1),
          },
          {
            ...base,
            id: 'war',
            description: 'war',
            quantity: new Prisma.Decimal(1),
            cost_bearer: CostBearer.WARRANTY,
          },
          {
            ...base,
            id: 'int',
            description: 'int',
            quantity: new Prisma.Decimal(1),
            cost_bearer: CostBearer.INTERNAL,
          },
          {
            ...base,
            id: 'good',
            description: 'good',
            quantity: new Prisma.Decimal(2),
            cost_bearer: CostBearer.GOODWILL,
            customer_share_pct: new Prisma.Decimal(50),
          },
        ],
      },
    ]);
    expect(lines.map((line) => line.id)).toEqual(['own', 'good']);
    // The customer share of 2 x 100 is 100 (split by amount, as on the invoice).
    expect(lines[1].quantity.mul(lines[1].unit_price).toFixed(2)).toBe(
      '100.00',
    );
  });

  it('rounds the line tax half-up to cents', () => {
    const [line] = buildWorkshopEstimateLines(
      [labor('line-1', '1', '0.03')],
      atEstimatePricing(),
    );

    expect(line.net).toBe('0.03');
    expect(line.tax).toBe('0.01');
    expect(line.gross).toBe('0.04');
  });

  it('sums line amounts into the same totals the invoice snapshot uses', () => {
    const lines = buildWorkshopEstimateLines(
      [labor('line-1', '2', '90'), labor('line-2', '1', '50')],
      atEstimatePricing(),
    );

    expect(buildWorkshopEstimateTotals(lines)).toEqual({
      total_net: '230.00',
      total_tax: '46.00',
      total_gross: '276.00',
      tax_breakdown: [
        { rate: '20.00', net: '230.00', tax: '46.00', gross: '276.00' },
      ],
    });
  });

  it('flags zero unit price and claimed fitment as customer send blockers', () => {
    const sources: EstimateSourceLine[] = [
      labor('line-zero', '1', '0'),
      {
        ...labor('line-fit', '1', '25'),
        type: 'PART',
        fitment_notes: 'Front axle only',
      },
      // AUT-4775: a loaner fee keeps its reason in the same column.
      {
        ...labor('line-fee', '1', '25'),
        type: 'FEE',
        fitment_notes: 'Tankdifferenz',
      },
    ];

    expect(collectEstimateCustomerSendBlockers(sources)).toEqual([
      {
        code: 'ZERO_UNIT_PRICE',
        source_line_id: 'line-zero',
        item_no: 'LAB-OIL',
        description: 'Ölwechsel',
      },
      {
        code: 'CLAIMED_FITMENT',
        source_line_id: 'line-fit',
        item_no: 'LAB-OIL',
        description: 'Ölwechsel',
      },
    ]);
  });

  it('does not block a package text line but still blocks an ordinary zero-price line', () => {
    const packageText: EstimateSourceLine = {
      ...labor('line-text', '1', '0'),
      type: 'FEE',
      item_no: 'TEXT',
      description: 'Hinweis',
      package_version_id: 'ver-1',
      line_discount_type: null,
      line_discount_value: null,
    };
    const manualTextNoPackage: EstimateSourceLine = {
      ...packageText,
      id: 'line-manual',
      package_version_id: null,
      line_discount_type: null,
      line_discount_value: null,
    };

    expect(
      collectEstimateCustomerSendBlockers([
        packageText,
        manualTextNoPackage,
        labor('line-zero', '1', '0'),
      ]).map((blocker) => [blocker.code, blocker.source_line_id]),
    ).toEqual([
      ['ZERO_UNIT_PRICE', 'line-manual'],
      ['ZERO_UNIT_PRICE', 'line-zero'],
    ]);
  });
});

describe('fixed-price labor lines (AUT-4352)', () => {
  const free: EstimateSourceLine = {
    ...labor('line-free', '1', '0'),
    is_fixed_price: true,
  };

  it('marks the line and does not block sending a free one', () => {
    const [line] = buildWorkshopEstimateLines([free], atEstimatePricing());
    expect(line.is_fixed_price).toBe(true);
    expect(
      collectEstimateCustomerSendBlockers([free]),
    ).toEqual([]);
  });

  it('leaves other lines unmarked', () => {
    const [line] = buildWorkshopEstimateLines(
      [labor('line-1', '1', '90')],
      atEstimatePricing(),
    );
    expect(line).not.toHaveProperty('is_fixed_price');
  });
});
