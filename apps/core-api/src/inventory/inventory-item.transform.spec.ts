import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { transformInventoryListItem } from './inventory-item.transform.js';
import type { AtpService } from './atp.service.js';

const atp = {
  sumAtp: () => ({
    quantityOnHand: new Prisma.Decimal(5),
    quantityAvailable: new Prisma.Decimal(3),
  }),
} as unknown as AtpService;

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'c1',
    sku: 'OF-1007-MAH',
    name: 'Ölfilter',
    tenant_id: 't1',
    brand: { name: 'Mahle' },
    brand_id: 1,
    retail_price: new Prisma.Decimal('67.00'),
    cost_price: new Prisma.Decimal('17.00'),
    revision: 1n,
    stocks: [],
    superseded_by: null,
    defaultLocations: [],
    vendorArticles: [],
    ...overrides,
  } as never;
}

describe('transformInventoryListItem purchase cost', () => {
  it('exposes shelf and free stock separately (AUT-4110)', () => {
    const out = transformInventoryListItem(row(), atp, 's1');
    expect(out).toMatchObject({ quantity_on_hand: 5, quantity_available: 3 });
  });

  it('exposes cost_price next to the retail price', () => {
    const out = transformInventoryListItem(row(), atp, 's1');
    expect(out.price).toBe(67);
    expect(out.cost_price).toBe(17);
    expect(out.vendor_costs).toEqual([]);
  });

  it('returns null cost_price when unknown and the newest supplier price per vendor', () => {
    const out = transformInventoryListItem(
      row({
        cost_price: null,
        vendorArticles: [
          {
            vendor_id: 'v1',
            last_cost: new Prisma.Decimal('15.00'),
            updatedAt: new Date('2026-01-01'),
          },
          {
            vendor_id: 'v1',
            last_cost: new Prisma.Decimal('16.50'),
            updatedAt: new Date('2026-02-01'),
          },
        ],
      }),
      atp,
      's1',
    );
    expect(out.cost_price).toBeNull();
    expect(out.vendor_costs).toEqual([{ vendor_id: 'v1', last_cost: 16.5 }]);
  });
});

describe('transformInventoryListItem default bins', () => {
  const siteDefault = {
    warehouse_root_id: null,
    location_id: 'bin-site',
    location: { name: 'Regal A, Fach 02' },
  };
  const warehouseOne = {
    warehouse_root_id: 'wh-1',
    location_id: 'bin-wh1',
    location: { name: 'Regal B, Fach 01' },
  };
  const warehouseTwo = {
    warehouse_root_id: 'wh-2',
    location_id: 'bin-wh2',
    location: { name: 'Regal C, Fach 03' },
  };

  it('exposes every default per warehouse root so the client can apply the backend rule', () => {
    const out = transformInventoryListItem(
      row({ defaultLocations: [warehouseOne, warehouseTwo, siteDefault] }),
      atp,
      's1',
    );
    expect(out.default_locations).toEqual([
      { warehouse_root_id: 'wh-1', location_id: 'bin-wh1' },
      { warehouse_root_id: 'wh-2', location_id: 'bin-wh2' },
      { warehouse_root_id: null, location_id: 'bin-site' },
    ]);
    expect(out.default_location).toBe('Regal A, Fach 02');
  });

  it('returns an empty list without defaults', () => {
    expect(
      transformInventoryListItem(row(), atp, 's1').default_locations,
    ).toEqual([]);
  });
});

describe('transformInventoryListItem brand vendors (AUT-1569)', () => {
  it('lists the vendors supplying the brand when they were loaded', () => {
    const out = transformInventoryListItem(
      row({
        brand: {
          name: 'Brembo',
          vendors: [{ id: 'v9', name: 'Brembo Teile', email: 'x' }],
        },
      }),
      atp,
      's1',
    );
    expect(out.brand_vendors).toEqual([{ id: 'v9', name: 'Brembo Teile' }]);
  });

  it('omits brand_vendors for ordinary list rows', () => {
    const out = transformInventoryListItem(row(), atp, 's1');
    expect(out).not.toHaveProperty('brand_vendors');
  });
});

describe('transformInventoryListItem unit (AUT-1466)', () => {
  it('exposes the item unit so quantities render with it', () => {
    expect(transformInventoryListItem(row({ unit: 'l' }), atp, 's1').unit).toBe(
      'l',
    );
  });
});

describe('transformInventoryListItem warehouse location (AUT-1470)', () => {
  it('returns null instead of a display text when the item has no stock location', () => {
    expect(
      transformInventoryListItem(row(), atp, 's1').warehouse_location,
    ).toBeNull();
  });
});

describe('transformInventoryListItem primary bin (AUT-2292)', () => {
  const stock = (id: string, onHand: string, reserved: string) => ({
    id,
    location_id: id,
    quantity_on_hand: new Prisma.Decimal(onHand),
    quantity_reserved: new Prisma.Decimal(reserved),
    location: {
      code: `C-${id}`,
      name: 'Standardplatz',
      site_id: 's1',
      type: 'bin',
    },
  });

  it('shows "Code — Name" of the fullest bin plus the count of further bins', () => {
    const out = transformInventoryListItem(
      row({
        stocks: [
          stock('a', '1', '0'),
          stock('b', '15', '2'),
          stock('c', '9', '9'),
        ],
      }),
      atp,
      's1',
    );
    expect(out.warehouse_location).toBe('C-b — Standardplatz');
    expect(out.warehouse_location_quantity).toBe(13);
    expect(out.warehouse_location_more).toBe(1);
  });

  it('shows no "+N" with a single bin', () => {
    const out = transformInventoryListItem(
      row({ stocks: [stock('a', '4', '0')] }),
      atp,
      's1',
    );
    expect(out.warehouse_location_more).toBe(0);
  });

  it('uses only bins of the filtered warehouse and its quantity', () => {
    const out = transformInventoryListItem(
      row({ stocks: [stock('tire', '26', '0'), stock('vie', '6', '0')] }),
      atp,
      's1',
      new Set(['vie']),
    );
    expect(out.warehouse_location).toBe('C-vie — Standardplatz');
    expect(out.warehouse_location_quantity).toBe(6);
    expect(out.warehouse_location_more).toBe(0);
  });

  it('falls back to the lowest bin id when nothing is available', () => {
    const out = transformInventoryListItem(
      row({ stocks: [stock('b', '2', '2'), stock('a', '0', '0')] }),
      atp,
      's1',
    );
    expect(out.warehouse_location).toBe('C-a — Standardplatz');
  });
});

describe('transformInventoryListItem availability_clamped (AUT-3123)', () => {
  const clampedAtp = {
    sumAtp: () => ({
      quantityOnHand: new Prisma.Decimal(1),
      quantityAvailable: new Prisma.Decimal(0),
      availabilityClamped: true,
    }),
  } as unknown as AtpService;

  it('flags an item whose bin was reserved above on-hand and shows available 0', () => {
    const out = transformInventoryListItem(row(), clampedAtp, 's1');
    expect(out.quantity_available).toBe(0);
    expect(out.status).toBe('OUT_OF_STOCK');
    expect(out).toMatchObject({ availability_clamped: true });
  });

  it('leaves the flag out for a healthy item', () => {
    const out = transformInventoryListItem(row(), atp, 's1');
    expect(out).not.toHaveProperty('availability_clamped');
  });
});
