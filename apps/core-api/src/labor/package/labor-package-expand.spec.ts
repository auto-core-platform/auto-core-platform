import { describe, expect, it } from 'vitest';
import { LaborPackageItemType, Prisma } from '@prisma/client';
import {
  expandPackageItems,
  type PackageItemSource,
} from './labor-package-expand.js';
import { distributeFixedPrice } from './labor-package-price.js';

const dec = (value: Prisma.Decimal.Value) => new Prisma.Decimal(value);
const base = {
  packageVersionId: '11111111-1111-4111-8111-111111111111',
  packageGroupId: '22222222-2222-4222-8222-222222222222',
  packageName: 'Service A',
};

function labor(hours: string, rate: string, order = 0): PackageItemSource {
  return {
    type: LaborPackageItemType.LABOR,
    description: null,
    quantity: dec(hours),
    unit_price: null,
    sort_order: order,
    labor_operation: {
      id: 'op-1',
      code: 'SVC-A',
      description: 'Inspection',
      hourly_rate: dec(rate),
      internal_cost: null,
      category_id: null,
    },
    catalog_item: null,
  };
}

function part(qty: string, price: string, order = 1): PackageItemSource {
  return {
    type: LaborPackageItemType.PART,
    description: null,
    quantity: dec(qty),
    unit_price: null,
    sort_order: order,
    labor_operation: null,
    catalog_item: {
      id: 'cat-1',
      sku: 'OIL-5W30',
      name: 'Engine oil',
      retail_price: dec(price),
      cost_price: null,
    },
  };
}

function netTotal(lines: ReturnType<typeof expandPackageItems>) {
  return lines.reduce(
    (sum, line) =>
      sum.add(
        dec(line.quantity as Prisma.Decimal).mul(
          dec(line.unit_price as Prisma.Decimal),
        ),
      ),
    dec(0),
  );
}

describe('expandPackageItems', () => {
  it('keeps list prices without a fixed price and tags every line with the package', () => {
    const lines = expandPackageItems(
      [labor('1.5', '100'), part('4', '12.50')],
      null,
      base,
    );
    expect(lines.map((l) => l.item_no)).toEqual(['SVC-A', 'OIL-5W30']);
    expect(netTotal(lines).toFixed(2)).toBe('200.00');
    expect(lines.every((l) => l.package_group_id === base.packageGroupId)).toBe(
      true,
    );
  });

  it('distributes a fixed price so the package sums exactly', () => {
    const lines = expandPackageItems(
      [labor('1.5', '100'), part('4', '12.50')],
      dec('149.00'),
      base,
    );
    expect(netTotal(lines).toFixed(2)).toBe('149.00');
  });

  it('sums exactly for awkward quantities via a residual line', () => {
    const lines = expandPackageItems(
      [labor('0.333', '90'), part('3', '7.77'), part('7', '1.11', 2)],
      dec('99.99'),
      base,
    );
    expect(netTotal(lines).toFixed(2)).toBe('99.99');
  });

  it('supports an intentional free fixed price of 0.00', () => {
    const lines = expandPackageItems([labor('1', '100')], dec('0.00'), base);
    expect(netTotal(lines).toFixed(2)).toBe('0.00');
  });

  it('adds TEXT items as zero-price lines', () => {
    const text: PackageItemSource = {
      ...labor('0', '0', 2),
      type: LaborPackageItemType.TEXT,
      description: 'Includes oil filter',
      labor_operation: null,
    };
    const lines = expandPackageItems(
      [labor('1', '100'), text],
      dec('80.00'),
      base,
    );
    expect(dec(lines[1].unit_price as Prisma.Decimal).toFixed(0)).toBe('0');
    expect(netTotal(lines).toFixed(2)).toBe('80.00');
  });
});

describe('distributeFixedPrice', () => {
  it('uses equal shares when all list totals are zero', () => {
    const { unitPrices, residual } = distributeFixedPrice(
      [
        { quantity: dec(1), unit_price: dec(0), priced: true },
        { quantity: dec(1), unit_price: dec(0), priced: true },
      ],
      dec('10.01'),
    );
    expect(unitPrices.reduce((s, p) => s.add(p), dec(0)).toFixed(2)).toBe(
      '10.01',
    );
    expect(residual.isZero()).toBe(true);
  });

  it('returns the whole price as residual when no line is priced', () => {
    const { residual } = distributeFixedPrice([], dec('25.00'));
    expect(residual.toFixed(2)).toBe('25.00');
  });
});

describe('expandPackageItems fallbacks', () => {
  it('prefers the item price and description over operation and part defaults', () => {
    const labor1 = {
      ...labor('1', '90'),
      unit_price: dec('70'),
      description: 'Custom',
    };
    const part1 = {
      ...part('2', '10'),
      unit_price: dec('8'),
      description: 'Own part',
    };
    const lines = expandPackageItems([labor1, part1], null, base);
    expect(lines[0]).toMatchObject({
      description: 'Custom',
      hourly_rate_snapshot: dec('70'),
    });
    expect(lines[1]).toMatchObject({
      description: 'Own part',
      item_no: 'OIL-5W30',
    });
    expect(netTotal(lines).toFixed(2)).toBe('86.00');
  });

  it('falls back to the package name and zero price without references', () => {
    const bareLabor = { ...labor('1', '90'), labor_operation: null };
    const barePart = { ...part('1', '10'), catalog_item: null };
    const lines = expandPackageItems([bareLabor, barePart], null, base);
    expect(lines.map((l) => l.description)).toEqual(['Service A', 'Service A']);
    expect(lines.map((l) => l.item_no)).toEqual(['LABOR', 'PART']);
    expect(netTotal(lines).toFixed(2)).toBe('0.00');
  });
});

describe('distributeFixedPrice rounding edge', () => {
  it('never gives a line a negative price and keeps the total exact', () => {
    const lines = Array.from({ length: 5 }, () => ({
      quantity: dec(1),
      unit_price: dec('1.00'),
      priced: true,
    }));
    const { unitPrices, residual } = distributeFixedPrice(lines, dec('0.03'));
    expect(unitPrices.every((price) => price.gte(0))).toBe(true);
    const sum = unitPrices.reduce((acc, price) => acc.add(price), dec(0));
    expect(sum.add(residual).toFixed(2)).toBe('0.03');
  });
});

describe('expandPackageItems with a fixed-price operation (AUT-4352)', () => {
  const fixedItem = (): PackageItemSource => {
    const item = labor('1.5', '100');
    return {
      ...item,
      labor_operation: { ...item.labor_operation!, fixed_price_net: dec('49') },
    };
  };

  it('bills the fixed price once and keeps the time for planning', () => {
    const [line] = expandPackageItems([fixedItem()], null, base);
    expect(line).toMatchObject({
      is_fixed_price: true,
      hourly_rate_snapshot: null,
    });
    expect((line.quantity as Prisma.Decimal).toString()).toBe('1');
    expect((line.unit_price as Prisma.Decimal).toString()).toBe('49');
    expect((line.standard_aw as Prisma.Decimal).toString()).toBe('1.5');
  });
});
