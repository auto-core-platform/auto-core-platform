import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  reportFractionalWholeUnitStock,
  type FractionalStockStore,
} from './report-fractional-whole-unit-stock.js';

const row = (
  id: string,
  unit: string,
  quantity: string,
  tenant = 't-1',
  item = `item-${id}`,
) => ({
  id,
  tenant_id: tenant,
  catalog_item_id: item,
  quantity_on_hand: new Prisma.Decimal(quantity),
  catalog_item: { unit },
});

describe('reportFractionalWholeUnitStock (AUT-2553)', () => {
  it('counts fractional stock of whole-unit parts only, per tenant', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([
        row('1', 'pcs', '0.5'),
        row('2', 'pcs', '3'),
        row('3', 'l', '2.5'),
        row('4', 'set', '1.5', 't-2'),
        row('5', 'pcs', '2.5', 't-1', 'item-1'),
      ]);

    const report = await reportFractionalWholeUnitStock({
      inventoryStock: { findMany },
    });

    expect(report).toEqual({
      stockRows: 3,
      parts: 2,
      byTenant: {
        't-1': { stockRows: 2, parts: 1 },
        't-2': { stockRows: 1, parts: 1 },
      },
    });
  });

  it('reports nothing for clean stock', async () => {
    const report = await reportFractionalWholeUnitStock({
      inventoryStock: {
        findMany: vi.fn().mockResolvedValue([row('1', 'pcs', '4')]),
      },
    });

    expect(report).toEqual({ stockRows: 0, parts: 0, byTenant: {} });
  });
});
