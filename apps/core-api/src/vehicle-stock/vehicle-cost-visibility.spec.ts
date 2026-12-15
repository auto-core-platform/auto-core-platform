import { Prisma } from '@prisma/client';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PermissionResolver } from '../permissions/permission-resolver.js';
import {
  VehicleCostVisibility,
  omitVehicleCost,
} from './vehicle-cost-visibility.js';

const detail = {
  id: 'v1',
  stock_cost_basis: new Prisma.Decimal('23500.00'),
  cost_basis: '23500.00',
  ledger_entries: [{ id: 'l1', amount: '23500.00' }],
  purchases: [
    { id: 'p1', purchase_price: '23500.00', vendor: { name: 'Lieferant' } },
  ],
  sales: [
    {
      id: 's1',
      sale_price: new Prisma.Decimal('27900.00'),
      cost_basis_snapshot: '23500.00',
      margin_vat_snapshot: '10.00',
      trade_in_purchase: { purchase_price: '4000.00' },
    },
  ],
  summary: { over_90_cost_basis: '1.00', page_calculated_profit_total: '2.00' },
};

describe('omitVehicleCost', () => {
  it('removes cost and margin keys at any depth, keeps the rest and Decimal values', () => {
    const result = omitVehicleCost(detail);
    expect(result).toEqual({
      id: 'v1',
      purchases: [{ id: 'p1', vendor: { name: 'Lieferant' } }],
      sales: [
        {
          id: 's1',
          sale_price: detail.sales[0].sale_price,
          trade_in_purchase: { purchase_price: '4000.00' },
        },
      ],
      summary: {},
    });
    expect(result.sales[0].sale_price).toBeInstanceOf(Prisma.Decimal);
  });

  it('passes empty values through', () => {
    expect(omitVehicleCost(null)).toBeNull();
    expect(omitVehicleCost([])).toEqual([]);
  });
});

function visibility(permissions: string[]) {
  const tenantContext = {
    getAuthenticatedUser: () => ({ userId: 'u1', role: 'SALES' }),
    getTenantId: () => Promise.resolve('t1'),
  } as unknown as TenantContextService;
  const resolver = {
    resolve: jest.fn().mockResolvedValue({
      role: 'SALES',
      permissions: new Set(permissions),
    }),
  } as unknown as PermissionResolver;
  return {
    service: new VehicleCostVisibility(tenantContext, resolver),
    resolver,
  };
}

describe('VehicleCostVisibility', () => {
  it('hides cost for a caller without vehicle_stock.cost.read (SALES)', async () => {
    const { service } = visibility(['vehicle_stock.read']);
    const result = await service.project(Promise.resolve(detail));
    expect(JSON.stringify(result)).not.toContain('23500');
  });

  it('keeps cost for a caller with vehicle_stock.cost.read, resolved for the caller tenant', async () => {
    const { service, resolver } = visibility(['vehicle_stock.cost.read']);
    const result = await service.project(Promise.resolve(detail));
    expect(result).toBe(detail);
    expect(resolver.resolve).toHaveBeenCalledWith(expect.anything(), {
      userId: 'u1',
      tenantId: 't1',
    });
  });

  it('hides cost without an authenticated user', async () => {
    const service = new VehicleCostVisibility({
      getAuthenticatedUser: () => undefined,
    } as unknown as TenantContextService);
    expect(await service.canRead()).toBe(false);
  });
});
