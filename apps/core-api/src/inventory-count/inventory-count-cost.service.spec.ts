import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { InventoryCountCostService } from './inventory-count-cost.service.js';

import Decimal = Prisma.Decimal;

function buildTx(overrides: Record<string, unknown> = {}) {
  const calls = { valuation: 0, receipt: 0, catalog: 0, vendor: 0 };
  const tx = {
    site: {
      findFirst: () => Promise.resolve({ legal_entity_id: 'le-1' }),
      findMany: () => Promise.resolve([{ id: 'site-1' }]),
    },
    inventoryValuation: {
      findMany: () => {
        calls.valuation += 1;
        return Promise.resolve([
          { catalog_item_id: 'avg', average_unit_cost: new Decimal('4.5') },
        ]);
      },
    },
    inventoryTransaction: {
      findMany: () => {
        calls.receipt += 1;
        return Promise.resolve([
          { item_id: 'receipt', cost_basis: new Decimal('7') },
        ]);
      },
    },
    catalogItem: {
      findMany: () => {
        calls.catalog += 1;
        return Promise.resolve([
          { id: 'catalog', cost_price: new Decimal('3') },
        ]);
      },
    },
    vendorArticle: {
      findMany: () => {
        calls.vendor += 1;
        return Promise.resolve([
          { catalog_item_id: 'vendor', last_cost: new Decimal('2') },
        ]);
      },
    },
    ...overrides,
  };
  return { tx, calls };
}

describe('InventoryCountCostService', () => {
  it('resolves average, then receipt, catalog and vendor cost in one batch and leaves unvalued items out', async () => {
    const { tx, calls } = buildTx();
    const service = new InventoryCountCostService();

    const costs = await service.resolve(tx as never, 't-1', 'site-1', [
      'avg',
      'receipt',
      'catalog',
      'vendor',
      'none',
      'avg',
    ]);

    expect(costs.get('avg')).toMatchObject({ valueSource: 'AVG' });
    expect(costs.get('avg')?.unitCost.toString()).toBe('4.5');
    expect(costs.get('receipt')).toMatchObject({ valueSource: 'LAST_EK' });
    expect(costs.get('receipt')?.unitCost.toString()).toBe('7');
    expect(costs.get('catalog')?.unitCost.toString()).toBe('3');
    expect(costs.get('vendor')?.unitCost.toString()).toBe('2');
    expect(costs.has('none')).toBe(false);
    expect(calls).toEqual({ valuation: 1, receipt: 1, catalog: 1, vendor: 1 });
  });

  it('does not query anything for an empty item list', async () => {
    const { tx, calls } = buildTx();
    const costs = await new InventoryCountCostService().resolve(
      tx as never,
      't-1',
      'site-1',
      [],
    );
    expect(costs.size).toBe(0);
    expect(calls.valuation).toBe(0);
  });
});
