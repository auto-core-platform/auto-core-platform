import { describe, expect, it } from 'vitest';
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
  currentStaged?: number;
  countPostedSinceEntry?: string | null;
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
    currentStaged:
      overrides.currentStaged !== undefined
        ? new Decimal(overrides.currentStaged)
        : undefined,
    countPostedSinceEntry: overrides.countPostedSinceEntry,
  };
}

describe('planInventoryCountPosting', () => {
  it('books the first of two overlapping counts, blocks the second', () => {
    const first = planInventoryCountPosting([
      line({ countedQty: 3, onHandAtCount: 2, currentOnHand: 2 }),
    ]);
    const second = planInventoryCountPosting([
      line({
        countedQty: 3,
        onHandAtCount: 2,
        currentOnHand: 3,
        countPostedSinceEntry: 'IV-2026-0018',
      }),
    ]);

    expect(first.rows.map((row) => row.difference.toString())).toEqual(['1']);
    expect(second.rows).toEqual([]);
    expect(second.alreadyBooked).toHaveLength(1);
    expect(second.alreadyBooked[0].bookedByCountNumber).toBe('IV-2026-0018');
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
      expect.objectContaining({
        lineId: 'line-1',
        sku: 'SKU-1',
        locationCode: 'BIN-1',
      }),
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

  it('AUT-3153: blocks a line whose result falls below staged quantity in a tote', () => {
    const plan = planInventoryCountPosting([
      line({
        countedQty: 0,
        onHandAtCount: 2,
        currentOnHand: 2,
        currentReserved: 0,
        currentStaged: 2,
      }),
    ]);

    expect(plan.rows).toEqual([]);
    expect(plan.blocked).toEqual([
      expect.objectContaining({
        lineId: 'line-1',
        sku: 'SKU-1',
        locationCode: 'BIN-1',
      }),
    ]);
  });

  it('AUT-3153: allows posting when result stays at or above staged quantity', () => {
    const plan = planInventoryCountPosting([
      line({
        countedQty: 2,
        onHandAtCount: 3,
        currentOnHand: 3,
        currentReserved: 0,
        currentStaged: 2,
      }),
    ]);

    expect(plan.blocked).toEqual([]);
    expect(plan.rows[0].difference.toString()).toBe('-1');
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
