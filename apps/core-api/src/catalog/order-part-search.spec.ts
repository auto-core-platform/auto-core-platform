import { describe, expect, it, vi } from 'vitest';
import { inventoryTermWhere } from '../inventory/inventory-search-where.js';
import {
  exactPartWhere,
  findExactFirst,
  partWordsWhere,
} from './order-part-search.js';

const rows = (...ids: string[]) => ids.map((id) => ({ id }));

describe('order part search (AUT-4055)', () => {
  it('WHEN the input has several words THEN each word must match on its own', () => {
    expect(partWordsWhere('Hella 1026').OR?.[0]).toEqual({
      AND: [inventoryTermWhere('Hella'), inventoryTermWhere('1026')],
    });
  });

  it('WHEN the input is a number THEN exact covers number with and without separators, EAN and OEM', () => {
    expect(exactPartWhere('bp-1026').OR).toEqual([
      { sku: { equals: 'bp-1026', mode: 'insensitive' } },
      { sku_search: { equals: 'bp1026', mode: 'insensitive' } },
      { ean: 'bp-1026' },
      { oem_normalized: { has: 'BP1026' } },
    ]);
  });

  it('WHEN there are more hits than the limit THEN the exact one stays on top, once', async () => {
    const find = vi
      .fn()
      .mockResolvedValueOnce(rows('exact'))
      .mockResolvedValueOnce(rows('a', 'b', 'exact'));

    await expect(findExactFirst('1026', 2, find)).resolves.toEqual(
      rows('exact', 'a'),
    );
    expect(find).toHaveBeenCalledTimes(2);
  });

  it('WHEN the typed spelling finds nothing THEN folded spellings are asked', async () => {
    const find = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(rows('oil-filter'));

    await expect(findExactFirst('Olfilter', 20, find)).resolves.toEqual(
      rows('oil-filter'),
    );
    expect(find).toHaveBeenLastCalledWith(partWordsWhere('Olfilter', true));
  });
});
