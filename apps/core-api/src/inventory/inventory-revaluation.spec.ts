import { describe, expect, it, vi } from 'vitest';
import { Prisma, TransactionType } from '@prisma/client';
import { replayPoolsInBatches } from './inventory-value.calc.js';
import { createRevaluationReplay } from './inventory-valuation-replay.js';
import { applyRevaluation } from './inventory-valuation.math.js';
import {
  reverseBillRevaluation,
  splitReversal,
  splitRevaluation,
} from './inventory-revaluation.js';

import Decimal = Prisma.Decimal;

const d = (value: string | number) => new Decimal(value);
const pool = (average: number | string | null, quantity: number) => ({
  averageUnitCost: average === null ? null : d(average),
  valuedQuantity: d(quantity),
});
/** 12 pieces ordered at 5.00 and billed at 9.00. */
const dearer = { units: d(12), stockableTotal: d(48), total: d(48) };
const amounts = (split: ReturnType<typeof splitRevaluation>) => [
  split.stockAmount.toFixed(2),
  split.priceDifference.toFixed(2),
];

describe('supplier bill revaluation (AUT-3275)', () => {
  it('books everything on the stock while all billed pieces are there', () => {
    expect(amounts(splitRevaluation(pool(5, 12), dearer))).toEqual([
      '48.00',
      '0.00',
    ]);
  });

  it('books 20 on the stock and 28 as price difference with 5 of 12 left', () => {
    expect(amounts(splitRevaluation(pool(5, 5), dearer))).toEqual([
      '20.00',
      '28.00',
    ]);
  });

  it('raises 420 over 22 pieces to 468 and the average to 21.2727', () => {
    const before = pool('19.0909', 22);
    const split = splitRevaluation(before, dearer);
    const after = applyRevaluation(before, split.stockAmount);
    expect(after.averageUnitCost!.toFixed(4)).toBe('21.2727');
    expect(
      applyRevaluation(after, split.stockAmount.neg()).averageUnitCost!.toFixed(
        4,
      ),
    ).toBe('19.0909');
  });

  it('lowers the value for a cheaper bill, never below zero', () => {
    const cheaper = { units: d(12), stockableTotal: d(-24), total: d(-24) };
    expect(amounts(splitRevaluation(pool(5, 12), cheaper))).toEqual([
      '-24.00',
      '0.00',
    ]);
    expect(amounts(splitRevaluation(pool(1, 12), cheaper))).toEqual([
      '-12.00',
      '-12.00',
    ]);
  });

  it('books a price difference only when there is no valued stock', () => {
    expect(amounts(splitRevaluation(pool(null, 0), dearer))).toEqual([
      '0.00',
      '48.00',
    ]);
    expect(amounts(splitRevaluation(pool(5, 0), dearer))).toEqual([
      '0.00',
      '48.00',
    ]);
  });

  it('takes back the stored amounts and moves what was sold since to the price difference', () => {
    const booked = {
      quantity: d(12),
      stockAmount: d(48),
      priceDifference: d(0),
    };
    expect(amounts(splitReversal(pool(9, 12), booked))).toEqual([
      '-48.00',
      '0.00',
    ]);
    expect(amounts(splitReversal(pool(9, 3), booked))).toEqual([
      '-12.00',
      '-36.00',
    ]);
    expect(amounts(splitReversal(pool(null, 0), booked))).toEqual([
      '0.00',
      '-48.00',
    ]);
  });

  /** 12 pieces billed before delivery: 5 arrived, were used up, then 7 arrived. */
  it('takes a bill with several rows back from the remaining stock only once', async () => {
    const row = (
      id: string,
      quantity: number,
      stock: number,
      rest: number,
    ) => ({
      id,
      legal_entity_id: 'le-1',
      catalog_item_id: 'item-1',
      quantity: d(quantity),
      stock_amount: d(stock),
      price_difference_amount: d(rest),
    });
    const stored = {
      id: 'pool-1',
      legal_entity_id: 'le-1',
      catalog_item_id: 'item-1',
      average_unit_cost: d(9),
      valued_quantity: d(7),
      last_booking_seq: 3n,
    };
    const create = vi.fn().mockResolvedValue({});
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(0),
      $queryRaw: vi.fn().mockResolvedValue([]),
      inventoryValuation: {
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany: vi.fn().mockResolvedValue([stored]),
        updateMany,
      },
      inventoryRevaluation: {
        // Newest first, as the reversal asks for them.
        findMany: vi
          .fn()
          .mockResolvedValue([
            row('r7', 7, 28, -28),
            row('r5', 5, 20, -20),
            row('post', 0, 0, 48),
          ]),
        create,
      },
    };

    await reverseBillRevaluation(
      tx as unknown as Prisma.TransactionClient,
      'tenant-1',
      'bill-1',
    );

    expect(
      create.mock.calls.map(([call]) => [
        call.data.reverses_id,
        call.data.stock_amount.toFixed(2),
        call.data.price_difference_amount.toFixed(2),
      ]),
    ).toEqual([
      ['r7', '-28.00', '28.00'],
      ['r5', '0.00', '0.00'],
      ['post', '0.00', '-48.00'],
    ]);
    expect(
      updateMany.mock.calls.at(-1)![0].data.average_unit_cost.toFixed(4),
    ).toBe('5.0000');
  });

  it('leaves a pool without average or quantity alone', () => {
    expect(applyRevaluation(pool(null, 3), d(10)).averageUnitCost).toBeNull();
    expect(
      applyRevaluation(pool(4, 0), d(10)).averageUnitCost!.toFixed(2),
    ).toBe('4.00');
  });

  it('keeps the bills in a past Stichtag value: before a later sale and after the last row', async () => {
    const row = (seq: bigint, quantity: number, type: TransactionType) => ({
      seq,
      item_id: 'item-1',
      type,
      quantity: d(quantity),
      cost_basis: d(5),
      note: null,
      reference_id: null,
      reversal_of_transaction_id: null,
    });
    const booked = (stockAmount: number, afterSeq: bigint) => ({
      legal_entity_id: 'le-1',
      catalog_item_id: 'item-1',
      stock_amount: d(stockAmount),
      after_booking_seq: afterSeq,
    });
    const rows = [
      row(1n, 12, TransactionType.PURCHASE_RECEIPT),
      row(2n, -6, TransactionType.WORKSHOP_CONSUMPTION),
    ];

    const pools = await replayPoolsInBatches(
      (after) =>
        Promise.resolve(rows.filter((r) => r.seq > (after ?? 0n)).slice(0, 1)),
      1,
      createRevaluationReplay(
        [booked(48, 1n), booked(6, 2n)],
        (r) => r.catalog_item_id,
      ),
    );

    // 12 at 5 + 48 = 9.00; 6 are used up; 6.00 more on the 6 left = 10.00.
    const pool = pools.get('item-1')!;
    expect(pool.valuedQuantity.toString()).toBe('6');
    expect(pool.averageUnitCost!.toFixed(2)).toBe('10.00');
  });
});
