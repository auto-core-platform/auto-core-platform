import { Prisma } from '@prisma/client';
import { transformInventoryListItem } from './inventory-item.transform.js';
import type { AtpService } from './atp.service.js';

const atp = {
  sumAtp: () => ({ quantityAvailable: new Prisma.Decimal(3) }),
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
    expect(transformInventoryListItem(row(), atp, 's1').warehouse_location).toBeNull();
  });
});
