import { describe, expect, it, vi } from 'vitest';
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
    resolve: vi.fn().mockResolvedValue({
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

const purchase = (status: string) => ({
  id: 'p1',
  status,
  purchase_price: '23500.00',
});

describe('VehicleCostVisibility.redact', () => {
  const body = {
    vehicle: { stock_cost_basis: '23500.00', make: 'Volvo' },
    sales: [
      {
        cost_basis_snapshot: '23500.00',
        margin_vat_snapshot: '10.00',
        purchase_price_snapshot: '23500.00',
        trade_in_purchase: { status: 'DRAFT', purchase_price: '4000.00' },
      },
    ],
    received: purchase('RECEIVED'),
    drafts: [purchase('DRAFT')],
    ledger: { cost_basis: '5.00' },
  };

  it('removes the Einstand anywhere without the permission, keeps the trade-in allowance and other domains', async () => {
    const { service } = visibility(['vehicle_purchase.read']);
    await expect(service.redact(body)).resolves.toEqual({
      vehicle: { make: 'Volvo' },
      sales: [{ trade_in_purchase: body.sales[0].trade_in_purchase }],
      received: { id: 'p1', status: 'RECEIVED' },
      drafts: [{ id: 'p1', status: 'DRAFT' }],
      ledger: { cost_basis: '5.00' },
    });
  });

  it('keeps the price of a draft for a caller who records purchases', async () => {
    const { service } = visibility(['vehicle_purchase.create']);
    await expect(
      service.redact([purchase('DRAFT'), purchase('CANCELLED')]),
    ).resolves.toEqual([purchase('DRAFT'), { id: 'p1', status: 'CANCELLED' }]);
  });

  it('returns the body unchanged with vehicle_stock.cost.read', async () => {
    const { service } = visibility(['vehicle_stock.cost.read']);
    await expect(service.redact(body)).resolves.toBe(body);
  });

  it('resolves no permission for a response without cost', async () => {
    const { service, resolver } = visibility([]);
    const other = { items: [{ purchase_order: 'PO-1' }], at: new Date(0) };
    await expect(service.redact(other)).resolves.toBe(other);
    expect(resolver.resolve).not.toHaveBeenCalled();
  });
});

describe('invoice snapshot margin block', () => {
  it('loses cost basis and margin VAT without the permission', async () => {
    const { service } = visibility([]);
    await expect(
      service.redact({
        snapshot: {
          margin: {
            cost_basis: '23500.00',
            purchase_price: '23000.00',
            margin_tax: '10.00',
            rate: '20',
          },
        },
      }),
    ).resolves.toEqual({ snapshot: { margin: { rate: '20' } } });
  });
});

describe('VehicleCostVisibility.projectCostEntry', () => {
  const entry = {
    id: 'l1',
    amount: '250.00',
    vehicle: { stock_cost_basis: '23750.00' },
  };

  it('removes amount and cost basis of a booked entry without the permission', async () => {
    const { service } = visibility(['vehicle_stock.cost.create']);
    await expect(
      service.projectCostEntry(Promise.resolve(entry)),
    ).resolves.toEqual({ id: 'l1', vehicle: {} });
  });

  it('keeps them with the permission', async () => {
    const { service } = visibility(['vehicle_stock.cost.read']);
    await expect(
      service.projectCostEntry(Promise.resolve(entry)),
    ).resolves.toBe(entry);
  });
});

describe('labor cost rates (AUT-4413)', () => {
  const order = {
    tasks: [
      {
        lineItems: [{ id: 'l1', qty: 2, internalCostRate: 45 }],
        line_items: [
          { id: 'l1', internal_cost_rate: 45, stock_prep_cost: 600 },
        ],
      },
    ],
    operation: { internalCost: 45 },
    workValueRow: { internal_cost: 45 },
    category: { default_internal_cost_rate: 45 },
    labor_summary: {
      line_items: [{ id: 'l1', revenue: 200, cost: 90, margin: 110 }],
      totals: { revenue: 200, cost: 90, margin: 110, margin_percent: 55 },
      has_cost_data: true,
    },
  };

  const redactAs = (role: 'OWNER' | 'SALES') =>
    new VehicleCostVisibility({
      getAuthenticatedUser: () => ({ role }),
    } as unknown as TenantContextService).redact(order);

  it('removes the rates and nulls labor cost and margin without the cost right', async () => {
    await expect(redactAs('SALES')).resolves.toEqual({
      tasks: [
        { lineItems: [{ id: 'l1', qty: 2 }], line_items: [{ id: 'l1' }] },
      ],
      operation: {},
      workValueRow: {},
      category: {},
      labor_summary: {
        line_items: [{ id: 'l1', revenue: 200, cost: null, margin: null }],
        totals: {
          revenue: 200,
          cost: null,
          margin: null,
          margin_percent: null,
        },
        has_cost_data: false,
      },
    });
  });

  it('keeps everything for a caller with the cost right', async () => {
    await expect(redactAs('OWNER')).resolves.toEqual(order);
  });
});

describe('omitVehicleCost on the stock age totals', () => {
  it('removes the count of vehicles without a cost basis', () => {
    expect(
      omitVehicleCost({
        summary: { totals: { count: 2, missing_cost_count: 1 } },
      }),
    ).toEqual({ summary: { totals: { count: 2 } } });
  });
});
