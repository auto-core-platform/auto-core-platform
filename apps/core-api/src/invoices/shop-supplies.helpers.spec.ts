import { describe, expect, it, vi } from 'vitest';
import { CostBearer, Prisma, ShopSuppliesBase } from '@prisma/client';
import {
  computeShopSuppliesNet,
  loadShopSuppliesSettings,
  withShopSupplies,
  type ShopSuppliesSettings,
} from './shop-supplies.helpers.js';

const dec = (v: string | number) => new Prisma.Decimal(v);

function settings(
  over: Partial<ShopSuppliesSettings> = {},
): ShopSuppliesSettings {
  return {
    percent: dec(5),
    base: ShopSuppliesBase.BOTH,
    cap_net: null,
    revenue_group: 'Kleinmaterial',
    ...over,
  };
}

const lines = [
  {
    type: 'LABOR',
    description: 'Labor',
    quantity: dec(2),
    unit_price: dec(100),
    tax_rate: dec(20),
  },
  {
    type: 'PART',
    description: 'Oil',
    quantity: dec(4),
    unit_price: dec(25),
    tax_rate: dec(20),
  },
  {
    type: 'FEE',
    description: 'Fee',
    quantity: dec(1),
    unit_price: dec(50),
    tax_rate: dec(20),
  },
];

describe('computeShopSuppliesNet', () => {
  it('applies the percentage to labor and parts (BOTH), ignoring fees', () => {
    expect(computeShopSuppliesNet(lines, settings()).toFixed(2)).toBe('15.00');
  });

  it('limits the base to labor or to parts', () => {
    expect(
      computeShopSuppliesNet(
        lines,
        settings({ base: ShopSuppliesBase.LABOR }),
      ).toFixed(2),
    ).toBe('10.00');
    expect(
      computeShopSuppliesNet(
        lines,
        settings({ base: ShopSuppliesBase.PARTS }),
      ).toFixed(2),
    ).toBe('5.00');
  });

  it('caps the surcharge at the net cap', () => {
    expect(
      computeShopSuppliesNet(
        lines,
        settings({ cap_net: dec('12.50') }),
      ).toFixed(2),
    ).toBe('12.50');
  });

  it('rounds half up to cents', () => {
    const one = [{ type: 'LABOR', quantity: dec(1), unit_price: dec('10.10') }];
    expect(
      computeShopSuppliesNet(one, settings({ percent: dec('2.5') })).toFixed(2),
    ).toBe('0.25');
  });

  it('excludes warranty and internal lines', () => {
    const mixed = [
      ...lines,
      {
        type: 'LABOR',
        quantity: dec(10),
        unit_price: dec(100),
        cost_bearer: CostBearer.WARRANTY,
      },
      {
        type: 'PART',
        quantity: dec(10),
        unit_price: dec(100),
        cost_bearer: CostBearer.INTERNAL,
      },
      {
        type: 'LABOR',
        quantity: dec(1),
        unit_price: dec(100),
        cost_bearer: CostBearer.GOODWILL,
      },
    ];
    expect(computeShopSuppliesNet(mixed, settings()).toFixed(2)).toBe('20.00');
  });
});

describe('withShopSupplies', () => {
  it('appends one flagged surcharge line with the base tax rate and revenue group', () => {
    const result = withShopSupplies(lines, settings());
    expect(result).toHaveLength(4);
    expect(result[3]).toMatchObject({
      is_shop_supplies: true,
      unit_price: expect.anything(),
      revenue_group_name: 'Kleinmaterial',
    });
    expect(String(result[3].unit_price)).toBe('15');
    expect(String(result[3].tax_rate)).toBe('20');
  });

  it('takes the highest rate of the base lines when they differ (AUT-4368)', () => {
    const mixed = [
      { ...lines[0], tax_rate: dec(10) },
      lines[1],
      { ...lines[2], tax_rate: dec(13) },
    ];
    expect(String(withShopSupplies(mixed, settings())[3].tax_rate)).toBe('20');
  });

  it('prefers a base line with a reason among equal rates (AUT-4368)', () => {
    const zero = [
      { ...lines[0], tax_rate: dec(0) },
      { ...lines[1], tax_rate: dec(0), tax_reason: 'Durchlaufend' },
    ];
    expect(withShopSupplies(zero, settings())[2]).toMatchObject({
      tax_reason: 'Durchlaufend',
    });
  });

  it('does not add a second line when drafted again', () => {
    const once = withShopSupplies(lines, settings());
    expect(withShopSupplies(once as typeof lines, settings())).toHaveLength(4);
  });

  it('adds nothing when disabled or when the base is zero', () => {
    expect(withShopSupplies(lines, null)).toHaveLength(3);
    expect(withShopSupplies([lines[2]], settings())).toHaveLength(1);
  });
});

describe('loadShopSuppliesSettings', () => {
  const run = (entity: object | null) =>
    loadShopSuppliesSettings(
      {
        site: {
          findFirst: vi.fn().mockResolvedValue({ legal_entity: entity }),
        },
      } as never,
      'tenant-1',
      'site-1',
    );

  it('returns null when the surcharge is off or has no percentage', async () => {
    expect(
      await run({
        shop_supplies_enabled: false,
        shop_supplies_percent: dec(5),
      }),
    ).toBeNull();
    expect(
      await run({ shop_supplies_enabled: true, shop_supplies_percent: null }),
    ).toBeNull();
    expect(await run(null)).toBeNull();
  });

  it('returns the entity settings when enabled', async () => {
    const result = await run({
      shop_supplies_enabled: true,
      shop_supplies_percent: dec(3),
      shop_supplies_base: ShopSuppliesBase.PARTS,
      shop_supplies_cap_net: dec(40),
      shop_supplies_revenue_group: null,
    });
    expect(result).toMatchObject({ base: ShopSuppliesBase.PARTS });
    expect(String(result?.percent)).toBe('3');
  });
});
