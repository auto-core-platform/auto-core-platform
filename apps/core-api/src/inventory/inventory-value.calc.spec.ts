import { describe, expect, it } from '@jest/globals';
import { Prisma } from '@prisma/client';
import {
  addBackdatedRows,
  buildValueLines,
  replayPools,
  replayPoolsInBatches,
  sumLateDifferences,
  sumValues,
} from './inventory-value.calc.js';

const d = (value: string | number) => new Prisma.Decimal(value);

const row = (
  type: 'PURCHASE_RECEIPT' | 'SALE_ISSUE' | 'TRANSFER_OUT',
  quantity: number,
  cost: number | null,
) => ({
  item_id: 'item',
  type,
  quantity: d(quantity),
  cost_basis: cost === null ? null : d(cost),
  note: null,
  reference_id: null,
  reversal_of_transaction_id: null,
});

describe('differences booked on a past day (AUT-4893)', () => {
  const line = (itemId: string, quantity: number, average: number | null) => ({
    itemId,
    quantity: d(quantity),
    averageUnitCost: average === null ? null : d(average),
    value: average === null ? null : d(quantity * average),
    stockQuantity: d(quantity),
  });
  const shown = (lines: ReturnType<typeof addBackdatedRows>) =>
    lines.map((entry) => [
      entry.itemId,
      entry.quantity.toString(),
      entry.stockQuantity.toString(),
      entry.averageUnitCost?.toString() ?? null,
      entry.value?.toString() ?? null,
    ]);

  it('enter the line with their booked value, not the average of that day', () => {
    const lines = addBackdatedRows(
      [line('a', 10, 4), line('b', 1, 7)],
      [{ item_id: 'a', quantity: d(-2), cost_basis: d(5) }],
    );

    // 40.00 less 2 x 5.00, as in the accounting export.
    expect(shown(lines)).toEqual([
      ['a', '8', '8', '3.75', '30'],
      ['b', '1', '1', '7', '7'],
    ]);
  });

  it('keep the quantity of stock without a price and its missing average', () => {
    const lines = addBackdatedRows(
      [line('unpriced', 10, null)],
      [{ item_id: 'unpriced', quantity: d(-2), cost_basis: d(5) }],
    );

    expect(shown(lines)).toEqual([['unpriced', '8', '8', null, '-10']]);
  });

  it('add a part found at the count and drop one that is gone', () => {
    const lines = addBackdatedRows(
      [line('gone', 2, 5)],
      [
        { item_id: 'gone', quantity: d(-2), cost_basis: d(5) },
        { item_id: 'found', quantity: d(3), cost_basis: d(2) },
      ],
    );

    expect(shown(lines)).toEqual([['found', '3', '3', '2', '6']]);
  });
});

describe('inventory value calculation', () => {
  it('replays receipts and issues into the moving average and ignores transfers', () => {
    const pool = replayPools([
      row('PURCHASE_RECEIPT', 10, 4),
      row('PURCHASE_RECEIPT', 10, 6),
      row('SALE_ISSUE', -5, null),
      row('TRANSFER_OUT', -5, null),
    ]).get('item')!;

    expect(pool.valuedQuantity.toString()).toBe('15');
    expect(pool.averageUnitCost?.toString()).toBe('5');
  });

  it('replays a counter return at its original cost (AUT-4534)', () => {
    const pool = replayPools([
      row('PURCHASE_RECEIPT', 10, 4.5),
      row('SALE_ISSUE', -4, 4.5),
      row('SALE_ISSUE', 1, 4.5),
    ]).get('item')!;

    expect(pool.valuedQuantity.toString()).toBe('7');
    expect(pool.averageUnitCost?.toString()).toBe('4.5');
  });

  it('values the pool for a legal entity and the site stock for one site', () => {
    const pools = new Map([
      ['a', { valuedQuantity: d(8), averageUnitCost: d('2.5') }],
    ]);
    const stock = new Map([
      ['a', d(10)],
      ['b', d(3)],
    ]);

    const entity = buildValueLines(pools, stock, false);
    const site = buildValueLines(pools, stock, true);

    expect(entity.map((l) => [l.itemId, l.quantity.toString()])).toEqual([
      ['a', '8'],
      ['b', '3'],
    ]);
    expect(entity[0].value?.toString()).toBe('20');
    expect(entity[0].stockQuantity.toString()).toBe('10');
    expect(entity[1].value).toBeNull();
    expect(site[0].value?.toString()).toBe('25');
  });

  it('drops items without quantity and stock, and sums only priced values', () => {
    const lines = buildValueLines(
      new Map([['a', { valuedQuantity: d(0), averageUnitCost: d(2) }]]),
      new Map([['a', d(0)]]),
      false,
    );

    expect(lines).toEqual([]);
    expect(sumValues([d('1.10'), null, d('2.20')]).toFixed(2)).toBe('3.30');
  });

  it('sums late count differences signed and counts rows without a cost', () => {
    const late = sumLateDifferences([
      { quantity: d(-2), cost_basis: d(4) },
      { quantity: d(1), cost_basis: null },
    ])!;

    expect(late.quantity.toString()).toBe('-1');
    expect(late.value.toString()).toBe('-8');
    expect(late.unvaluedCount).toBe(1);
    expect(sumLateDifferences([])).toBeNull();
  });

  it('replays a ledger in batches and continues after the last seq of each batch', async () => {
    const ledger = [
      row('PURCHASE_RECEIPT', 10, 4),
      row('PURCHASE_RECEIPT', 10, 6),
      row('SALE_ISSUE', -5, null),
      row('PURCHASE_RECEIPT', 5, 9),
      row('SALE_ISSUE', -1, null),
    ].map((r, index) => ({ ...r, seq: BigInt(index + 1) }));
    const asked: (bigint | null)[] = [];

    const pools = await replayPoolsInBatches((after) => {
      asked.push(after);
      return Promise.resolve(
        ledger.filter((r) => after === null || r.seq > after).slice(0, 2),
      );
    }, 2);

    expect(asked).toEqual([null, 2n, 4n]);
    expect(pools).toEqual(replayPools(ledger));
  });
});
