import { Prisma } from '@prisma/client';
import {
  onHandAtLedgerSeq,
  planInventoryCountPosting,
  type CountPostingLineInput,
} from './inventory-count-posting.plan.js';

import Decimal = Prisma.Decimal;

type LineOverrides = {
  countedQty?: number;
  onHandAtCount?: number;
  currentOnHand?: number;
  currentReserved?: number;
  countPostedSinceEntry?: boolean;
};

function line(overrides: LineOverrides): CountPostingLineInput {
  return {
    lineId: 'line-1',
    itemId: 'item-1',
    locationId: 'bin-1',
    sku: 'SKU-1',
    locationCode: 'BIN-1',
    countedQty: new Decimal(overrides.countedQty ?? 8),
    onHandAtCount: new Decimal(overrides.onHandAtCount ?? 10),
    currentOnHand: new Decimal(overrides.currentOnHand ?? 10),
    currentReserved: new Decimal(overrides.currentReserved ?? 0),
    countPostedSinceEntry: overrides.countPostedSinceEntry,
  };
}

describe('planInventoryCountPosting', () => {
  it('blocks a line another count already posted since the entry (3 counted, expected 2, stock now 3)', () => {
    const plan = planInventoryCountPosting([
      line({
        countedQty: 3,
        onHandAtCount: 2,
        currentOnHand: 3,
        countPostedSinceEntry: true,
      }),
    ]);

    expect(plan.rows).toEqual([]);
    expect(plan.alreadyBooked.map((entry) => entry.sku)).toEqual(['SKU-1']);
  });

  it('books the first of two overlapping counts, blocks the second', () => {
    const first = planInventoryCountPosting([
      line({ countedQty: 3, onHandAtCount: 2, currentOnHand: 2 }),
    ]);
    const second = planInventoryCountPosting([
      line({
        countedQty: 3,
        onHandAtCount: 2,
        currentOnHand: 3,
        countPostedSinceEntry: true,
      }),
    ]);

    expect(first.rows.map((row) => row.difference.toString())).toEqual(['1']);
    expect(second.rows).toEqual([]);
    expect(second.alreadyBooked).toHaveLength(1);
  });

  it('posts counted minus on-hand at the entry position', () => {
    const plan = planInventoryCountPosting([line({})]);

    expect(plan.blocked).toEqual([]);
    expect(plan.rows.map((row) => row.difference.toString())).toEqual(['-2']);
  });

  it('keeps later moves: on-hand 13 now, 10 at count, counted 8 still posts -2', () => {
    const plan = planInventoryCountPosting([line({ currentOnHand: 13 })]);

    expect(plan.rows[0].difference.toString()).toBe('-2');
  });

  it('skips lines without a difference', () => {
    const plan = planInventoryCountPosting([line({ countedQty: 10 })]);

    expect(plan.rows).toEqual([]);
    expect(plan.blocked).toEqual([]);
  });

  it('blocks a line whose result falls below reserved and names it', () => {
    const plan = planInventoryCountPosting([line({ currentReserved: 9 })]);

    expect(plan.rows).toEqual([]);
    expect(plan.blocked).toEqual([
      { lineId: 'line-1', sku: 'SKU-1', locationCode: 'BIN-1' },
    ]);
  });

  it('allows a result exactly equal to reserved', () => {
    const plan = planInventoryCountPosting([line({ currentReserved: 8 })]);

    expect(plan.blocked).toEqual([]);
    expect(plan.rows).toHaveLength(1);
  });

  it('posts a positive difference for a found item', () => {
    const plan = planInventoryCountPosting([
      line({ countedQty: 4, onHandAtCount: 0, currentOnHand: 0 }),
    ]);

    expect(plan.rows[0].difference.toString()).toBe('4');
  });
});

describe('onHandAtLedgerSeq', () => {
  it('removes only the moves booked after the entry position', () => {
    const moves = [
      { seq: 5n, quantity: new Decimal(4) },
      { seq: 9n, quantity: new Decimal(3) },
    ];

    expect(onHandAtLedgerSeq(new Decimal(13), moves, 5n).toString()).toBe('10');
    expect(onHandAtLedgerSeq(new Decimal(13), moves, 9n).toString()).toBe('13');
    expect(onHandAtLedgerSeq(new Decimal(13), moves, 4n).toString()).toBe('6');
  });
});
