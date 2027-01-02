import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  assertItemNumbersAllowed,
  itemNumbersData,
  normalizeItemNumbers,
} from './catalog-item-numbers.js';

/** Articles by id with their successor, all in tenant `t1`. */
function fakeTx(
  successors: Record<string, string | null>,
  eans: Record<string, { id: string; sku: string }> = {},
) {
  const findFirst = vi.fn(
    ({
      where,
    }: {
      where: { tenant_id: string; id?: unknown; ean?: string };
    }) => {
      if (where.tenant_id !== 't1') return null;
      if (where.ean !== undefined) return eans[where.ean] ?? null;
      const id = where.id as string;
      return id in successors ? { superseded_by_id: successors[id] } : null;
    },
  );
  // The advisory lock and the row locks are raw statements whose result is not read.
  const tx = {
    catalogItem: { findFirst },
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),
  };
  return { tx: tx as unknown as Prisma.TransactionClient, findFirst };
}

const codeOf = async (run: Promise<void>): Promise<unknown> => {
  try {
    await run;
  } catch (error) {
    return (error as BadRequestException | ConflictException).getResponse();
  }
  return undefined;
};

describe('catalog item numbers (AUT-3132)', () => {
  it('trims, drops blanks and duplicates, and reads blank as cleared', () => {
    expect(
      normalizeItemNumbers({
        ean: ' 4006381333931 ',
        oem_numbers: [' 04E 115 561 ', '', '04E 115 561'],
        superseded_by_id: null,
      }),
    ).toEqual({
      ean: '4006381333931',
      oem_numbers: ['04E 115 561'],
      superseded_by_id: null,
    });
    expect(normalizeItemNumbers({ ean: '  ', oem_numbers: [] })).toEqual({
      ean: null,
      oem_numbers: null,
    });
    expect(normalizeItemNumbers({})).toEqual({});
    expect(itemNumbersData({ oem_numbers: null })).toEqual({
      oem_numbers: Prisma.DbNull,
    });
  });

  it('refuses an EAN another article of the tenant holds and names it', async () => {
    const { tx, findFirst } = fakeTx(
      {},
      { '4006381333931': { id: 'a', sku: 'A-1' } },
    );
    await expect(
      codeOf(assertItemNumbersAllowed(tx, 't1', 'b', { ean: '4006381333931' })),
    ).resolves.toMatchObject({
      code: 'INVENTORY_ITEM_EAN_EXISTS',
      sku: 'A-1',
      itemId: 'a',
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 't1', ean: '4006381333931', id: { not: 'b' } },
      }),
    );
  });

  it.each([
    ['itself', 'a', 'a'],
    ['a direct circle', 'b', 'a'],
    ['a longer circle', 'c', 'a'],
  ])('refuses %s as successor', async (_name, itemId, successorId) => {
    const { tx } = fakeTx({ a: 'b', b: 'c', c: null });
    // `a -> b -> c`: pointing b or c back at a closes a circle.
    await expect(
      codeOf(
        assertItemNumbersAllowed(tx, 't1', itemId, {
          superseded_by_id: successorId,
        }),
      ),
    ).resolves.toMatchObject({ code: 'INVENTORY_ITEM_SUCCESSOR_CYCLE' });
  });

  it('refuses a successor the tenant does not have, and accepts a known one', async () => {
    const { tx, findFirst } = fakeTx({ b: null });
    await expect(
      codeOf(
        assertItemNumbersAllowed(tx, 't1', null, { superseded_by_id: 'x' }),
      ),
    ).resolves.toMatchObject({ code: 'INVENTORY_ITEM_SUCCESSOR_NOT_FOUND' });
    await expect(
      assertItemNumbersAllowed(tx, 't1', 'a', { superseded_by_id: 'b' }),
    ).resolves.toBeUndefined();
    for (const [args] of findFirst.mock.calls) {
      expect(args.where.tenant_id).toBe('t1');
    }
  });

  it('ends on a circle already stored behind the successor', async () => {
    const { tx } = fakeTx({ b: 'c', c: 'b' });
    await expect(
      assertItemNumbersAllowed(tx, 't1', 'a', { superseded_by_id: 'b' }),
    ).resolves.toBeUndefined();
  });
});
