import { describe, expect, it } from 'vitest';
import {
  AT_LINE_TAX,
  atEstimatePricing,
} from '../../invoices/line-tax-rate.spec.support.js';
import { LaborPackageItemType, Prisma } from '@prisma/client';
import { buildDraftInvoiceLinesFromOrder } from '../../invoices/invoice-creation.helpers.js';
import {
  buildWorkshopEstimateLines,
  buildWorkshopEstimateTotals,
  type EstimateSourceLine,
} from '../../workshop/workshop-estimate-lines.helpers.js';
import {
  expandPackageItems,
  type PackageItemSource,
} from './labor-package-expand.js';

const dec = (value: Prisma.Decimal.Value) => new Prisma.Decimal(value);
const base = {
  packageVersionId: '11111111-1111-4111-8111-111111111111',
  packageGroupId: '22222222-2222-4222-8222-222222222222',
  packageName: 'Service A',
};

const items: PackageItemSource[] = [
  {
    type: LaborPackageItemType.LABOR,
    description: 'Inspection',
    quantity: dec('1.5'),
    unit_price: dec('90.00'),
    sort_order: 0,
    labor_operation: {
      id: 'op-1',
      code: 'SVC-A',
      description: 'Inspection',
      hourly_rate: dec('90.00'),
      internal_cost: null,
      category_id: null,
    },
    catalog_item: null,
  },
  {
    type: LaborPackageItemType.PART,
    description: 'Oil',
    quantity: dec('4'),
    unit_price: dec('12.50'),
    sort_order: 1,
    labor_operation: null,
    catalog_item: {
      id: 'cat-1',
      sku: 'OIL',
      name: 'Oil',
      retail_price: dec('12.50'),
      cost_price: null,
    },
  },
];

const FIXED = '149.99';

/** A fixed-price package drafted as a task of a workshop order. */
function orderWithPackage() {
  const lines = expandPackageItems(items, dec(FIXED), base).map(
    (line, index) => ({ ...line, id: `line-${index}` }),
  );
  return { tasks: [{ id: 'task-1', line_items: lines }] };
}

describe('fixed-price package totals on documents', () => {
  it('drafts an invoice whose net total equals the fixed price', () => {
    const { totals } = buildDraftInvoiceLinesFromOrder(
      orderWithPackage() as never,
      'tenant-1',
      null,
      AT_LINE_TAX,
    );
    expect(totals.totalNet.toFixed(2)).toBe(FIXED);
  });

  it('builds an estimate whose net total equals the fixed price', () => {
    const sources = orderWithPackage().tasks[0].line_items.map((line) => ({
      ...line,
      fitment_notes: null,
      part_execution_status: null,
    }));
    const lines = buildWorkshopEstimateLines(
      sources as EstimateSourceLine[],
      atEstimatePricing(),
    );
    expect(buildWorkshopEstimateTotals(lines).total_net).toBe(FIXED);
  });

  it('adds the shop supplies surcharge on top of the fixed price when enabled', () => {
    const settings = {
      percent: dec('10'),
      base: 'BOTH',
      cap_net: null,
      revenue_group: null,
    };
    const { totals } = buildDraftInvoiceLinesFromOrder(
      orderWithPackage() as never,
      'tenant-1',
      settings as never,
      AT_LINE_TAX,
    );
    expect(totals.totalNet.toFixed(2)).toBe('164.99');
  });

  it('adds no surcharge when shop supplies are off', () => {
    const { lineItems } = buildDraftInvoiceLinesFromOrder(
      orderWithPackage() as never,
      'tenant-1',
      null,
      AT_LINE_TAX,
    );
    expect(lineItems.some((line) => line.is_shop_supplies)).toBe(false);
  });
});
