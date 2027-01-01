import { describe, expect, it, jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import {
  changeStockLevel,
  findBelowMinimumItemIds,
  isStockLevelAudit,
  mergeStockLevel,
  NO_STOCK_LEVEL,
  planStockLevel,
  sameStockLevel,
  stockLevelAudit,
  writeStockLevel,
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

const refusedAsInactive = expect.objectContaining({
  response: expect.objectContaining({ code: 'CATALOG_ITEM_INACTIVE' }),
});

describe('planStockLevel (AUT-4903)', () => {
  const active = { unit: 'pcs', deactivated_at: null };
  const inactive = { unit: 'pcs', deactivated_at: new Date('2026-12-01') };

  it('returns the stored values unchecked when nothing is sent', () => {
    // A fraction can be left on a piece item after a unit change.
    const fraction = { min_stock: 1.5, refill_to: null };
    expect(planStockLevel(active, {}, fraction)).toEqual(fraction);
  });

  it.each([
    [
      'clear only the refill quantity',
      { refill_to: null },
      { min_stock: 4, refill_to: null },
    ],
    ['remove the pair', { min_stock: null }, NO_STOCK_LEVEL],
    ['keep the same numbers', { min_stock: 4, refill_to: 10 }, stored],
  ])('lets a deactivated part %s', (_case, input, after) => {
    expect(planStockLevel(inactive, input, stored)).toEqual(after);
  });

  it.each([{ min_stock: 5 }, { refill_to: 12 }])(
    'refuses a different number on a deactivated part: %j',
    (input) => {
      expect(() => planStockLevel(inactive, input, stored)).toThrow(
        refusedAsInactive,
      );
      expect(() => planStockLevel(active, input, stored)).not.toThrow();
    },
  );
});

describe('sameStockLevel (AUT-4903)', () => {
  it('compares both values', () => {
    expect(sameStockLevel(stored, { ...stored })).toBe(true);
    expect(sameStockLevel(stored, { ...stored, min_stock: 3 })).toBe(false);
    expect(sameStockLevel(stored, { ...stored, refill_to: null })).toBe(false);
  });
});

describe('writing stock levels (AUT-4903)', () => {
  const scope = { tenantId: 't1', siteId: 's1', itemId: 'i1' };
  const key = { tenant_id: 't1', site_id: 's1', catalog_item_id: 'i1' };
  const createDb = () => {
    const call = () => jest.fn<(args: unknown) => Promise<unknown>>();
    const findFirst = call().mockResolvedValue({
      min_quantity: new Prisma.Decimal(4),
      refill_to: new Prisma.Decimal(10),
    });
    const upsert = call();
    const deleteMany = call();
    const updateMany = call();
    return {
      upsert,
      deleteMany,
      updateMany,
      db: {
        catalogItemStockLevel: { findFirst, upsert, deleteMany },
        catalogItem: { updateMany },
      } as never,
    };
  };

  it('writeStockLevel refuses a new number for a deactivated part and writes nothing', async () => {
    const { db, upsert, deleteMany } = createDb();
    await expect(
      writeStockLevel(
        db,
        scope,
        { min_stock: 5 },
        { unit: 'pcs', deactivated_at: new Date('2026-12-01') },
      ),
    ).rejects.toEqual(refusedAsInactive);
    expect(upsert).not.toHaveBeenCalled();
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('changeStockLevel stores the values and touches the part with its old updatedAt', async () => {
    const { db, upsert, updateMany } = createDb();
    const updatedAt = new Date('2026-12-30T08:00:00Z');
    await changeStockLevel(db, scope, stored, updatedAt);
    const values = { min_quantity: 4, refill_to: 10 };
    expect(upsert).toHaveBeenCalledWith({
      where: { tenant_id_site_id_catalog_item_id: key },
      create: { ...key, ...values },
      update: values,
    });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'i1', tenant_id: 't1' },
      data: { updatedAt },
    });
  });

  it('changeStockLevel removes the row of this site without a minimum', async () => {
    const { db, upsert, deleteMany, updateMany } = createDb();
    await changeStockLevel(db, scope, NO_STOCK_LEVEL, new Date());
    expect(deleteMany).toHaveBeenCalledWith({ where: key });
    expect(upsert).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledTimes(1);
  });
});

describe('isStockLevelAudit (AUT-4903)', () => {
  const audit = stockLevelAudit('s1', stored);

  it('accepts the audit of a bulk change and of an import', () => {
    expect(isStockLevelAudit(audit)).toBe(true);
    expect(isStockLevelAudit({ ...audit, importJobId: 'job-1' })).toBe(true);
  });

  it.each([
    ['a part page edit', { ...audit, sku: 'A-1' }],
    ['an edit without the site', { ...stored }],
    ['null', null],
    ['a list', [audit]],
  ])('refuses %s', (_case, after) => {
    expect(isStockLevelAudit(after)).toBe(false);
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
