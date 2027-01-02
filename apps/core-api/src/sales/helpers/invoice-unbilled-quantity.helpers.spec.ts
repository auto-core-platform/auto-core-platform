import { describe, expect, it } from 'vitest';
import { findUnbilledLines } from './invoice-unbilled-quantity.helpers.js';

const part = (quantity: number, id = 'part-1') => ({
  catalog_item_id: id,
  catalog_item: { sku: 'BF-100' },
  description: 'Brake pad',
  quantity,
  unit_price: 10,
});
const free = (description: string, quantity: number, unit_price = 25) => ({
  catalog_item_id: null,
  description,
  quantity,
  unit_price,
});

describe('findUnbilledLines (AUT-4437)', () => {
  it('reports nothing when the full quantity is billed', () => {
    expect(findUnbilledLines([part(3)], [part(3)])).toEqual([]);
  });

  it('reports the missing pieces of a lower quantity', () => {
    expect(findUnbilledLines([part(3)], [part(1)])).toEqual([
      {
        itemNo: 'BF-100',
        description: 'Brake pad',
        ordered: '3',
        billed: '1',
        missing: '2',
      },
    ]);
  });

  it('counts a removed line as missing', () => {
    expect(
      findUnbilledLines(
        [part(2), free('Delivery', 1)],
        [{ ...part(2), description: 'Brake pad' }],
      ),
    ).toEqual([
      {
        itemNo: null,
        description: 'Delivery',
        ordered: '1',
        billed: '0',
        missing: '1',
      },
    ]);
  });

  it('adds up a part listed on two order lines', () => {
    expect(findUnbilledLines([part(2), part(1)], [part(3)])).toEqual([]);
    expect(findUnbilledLines([part(2), part(1)], [part(2)])).toEqual([
      expect.objectContaining({ ordered: '3', billed: '2', missing: '1' }),
    ]);
  });

  it('does not let another part or an added free line make up for a shortfall', () => {
    expect(
      findUnbilledLines(
        [part(3)],
        [part(1), part(5, 'part-2'), free('Brake pad', 2, 10)],
      ),
    ).toEqual([expect.objectContaining({ missing: '2' })]);
  });

  it('ignores changed texts and added free lines', () => {
    expect(
      findUnbilledLines(
        [part(2), free('Delivery', 1)],
        [
          { ...part(2), description: 'Brake pad, front axle' },
          free('Delivery to the workshop', 1),
          free('Small parts', 1, 4),
        ],
      ),
    ).toEqual([]);
  });

  it('keeps decimal quantities exact', () => {
    expect(findUnbilledLines([part(0.3)], [part(0.1), part(0.1)])).toEqual([
      expect.objectContaining({ billed: '0.2', missing: '0.1' }),
    ]);
  });
});
