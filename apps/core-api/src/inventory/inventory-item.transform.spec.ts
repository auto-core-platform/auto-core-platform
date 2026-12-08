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
    unit: 'pcs',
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

describe('transformInventoryListItem unit (AUT-1466)', () => {
  it('exposes the item unit so quantities render with it', () => {
    expect(transformInventoryListItem(row({ unit: 'l' }), atp, 's1').unit).toBe(
      'l',
    );
  });
});
