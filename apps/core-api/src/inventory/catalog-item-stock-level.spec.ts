import { describe, expect, it, jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import {
  findBelowMinimumItemIds,
  mergeStockLevel,
  NO_STOCK_LEVEL,
} from './catalog-item-stock-level.js';

const stored = { min_stock: 4, refill_to: 10 };

describe('mergeStockLevel (AUT-3142)', () => {
  it('keeps omitted values and takes the sent ones', () => {
    expect(mergeStockLevel({ min_stock: 6 }, stored, 'pcs')).toEqual({
      min_stock: 6,
      refill_to: 10,
    });
  });

  it('clears the pair when only the minimum is cleared', () => {
    expect(mergeStockLevel({ min_stock: null }, stored, 'pcs')).toEqual(
      NO_STOCK_LEVEL,
    );
  });

  it.each([
    ['a refill quantity below the minimum', { refill_to: 2 }, stored],
    ['a refill quantity without a minimum', { refill_to: 2 }, NO_STOCK_LEVEL],
  ])('refuses %s', (_case, input, before) => {
    expect(() => mergeStockLevel(input, before, 'pcs')).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'INVENTORY_STOCK_LEVEL_INVALID',
        }),
      }),
    );
  });

  it('takes fractions for litres but not for pieces', () => {
    expect(
      mergeStockLevel({ min_stock: 1.5 }, NO_STOCK_LEVEL, 'l').min_stock,
    ).toBe(1.5);
    expect(() =>
      mergeStockLevel({ min_stock: 1.5 }, NO_STOCK_LEVEL, 'pcs'),
    ).toThrow();
  });
});

describe('findBelowMinimumItemIds (AUT-3142)', () => {
  const decimal = (value: number) => new Prisma.Decimal(value);
  const atp = {
    sumAtp: (rows: { quantity_on_hand: Prisma.Decimal }[]) => ({
      quantityAvailable: rows.reduce(
        (sum, row) => sum.add(row.quantity_on_hand),
        decimal(0),
      ),
    }),
  };

  it('reads levels and stock of one tenant and site only', async () => {
    const levels = jest.fn<(args: unknown) => Promise<unknown>>();
    levels.mockResolvedValue([
      { catalog_item_id: 'empty', min_quantity: decimal(1) },
      { catalog_item_id: 'enough', min_quantity: decimal(2) },
    ]);
    const stocks = jest.fn<(args: unknown) => Promise<unknown>>();
    stocks.mockResolvedValue([
      { catalog_item_id: 'enough', quantity_on_hand: decimal(2) },
    ]);

    const ids = await findBelowMinimumItemIds(
      {
        catalogItemStockLevel: { findMany: levels },
        inventoryStock: { findMany: stocks },
      } as never,
      atp as never,
      { tenantId: 't1', siteId: 's1' },
    );

    expect(ids).toEqual(['empty']);
    expect(levels.mock.calls[0]?.[0]).toMatchObject({
      where: { tenant_id: 't1', site_id: 's1' },
    });
    expect(stocks.mock.calls[0]?.[0]).toMatchObject({
      where: { tenant_id: 't1', site_id: 's1' },
    });
  });
});
