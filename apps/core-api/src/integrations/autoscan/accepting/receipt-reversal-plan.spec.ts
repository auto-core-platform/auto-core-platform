import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  allocateReversal,
  limitToStaged,
  reversalCap,
  type OpenReceipt,
} from './receipt-reversal-plan.js';

import Decimal = Prisma.Decimal;

const receipt = (id: string, bin: string, open: number): OpenReceipt => ({
  id,
  locationId: bin,
  unitCost: new Decimal(10),
  ledgerTransactionId: `ledger-${id}`,
  open: new Decimal(open),
});

const free = (entries: Record<string, number>) =>
  new Map(Object.entries(entries).map(([k, v]) => [k, new Decimal(v)]));

describe('receipt reversal plan', () => {
  it('takes the newest receipt first and continues with the older one', () => {
    const parts = allocateReversal(
      [receipt('new', 'A', 1), receipt('old', 'A', 2)],
      free({ A: 3 }),
      new Decimal(2),
    );

    expect(parts.map((p) => [p.receipt.id, p.quantity.toString()])).toEqual([
      ['new', '1'],
      ['old', '1'],
    ]);
  });

  it('spends the free stock of a shared bin once', () => {
    const cap = reversalCap({
      receipts: [receipt('new', 'A', 2), receipt('old', 'A', 2)],
      freeByBin: free({ A: 3 }),
      notInvoiced: new Decimal(4),
      staged: null,
    });

    expect(cap.toString()).toBe('3');
  });

  it('is the least of receipts, free bin stock, not invoiced and staged', () => {
    const input = {
      receipts: [receipt('r', 'A', 5)],
      freeByBin: free({ A: 4 }),
      notInvoiced: new Decimal(3),
      staged: new Decimal(2),
    };

    expect(reversalCap(input).toString()).toBe('2');
    expect(reversalCap({ ...input, staged: null }).toString()).toBe('3');
    expect(
      reversalCap({
        ...input,
        notInvoiced: new Decimal(9),
        staged: null,
      }).toString(),
    ).toBe('4');
  });

  it('is 0 without scanner receipts and for a bin without stock', () => {
    const base = {
      freeByBin: free({}),
      notInvoiced: new Decimal(3),
      staged: null,
    };

    expect(reversalCap({ ...base, receipts: [] }).toString()).toBe('0');
    expect(
      reversalCap({ ...base, receipts: [receipt('r', 'A', 2)] }).toString(),
    ).toBe('0');
  });

  it('is limited by what is not yet put away from the receiving bin', () => {
    const input = {
      receipts: [receipt('r', 'WE', 4)],
      freeByBin: free({ WE: 4 }),
      notInvoiced: new Decimal(4),
      staged: null,
    };

    expect(
      reversalCap({ ...input, notStored: new Decimal(1) }).toString(),
    ).toBe('1');
    expect(
      reversalCap({ ...input, notStored: new Decimal(0) }).toString(),
    ).toBe('0');
    expect(reversalCap({ ...input, notStored: null }).toString()).toBe('4');
  });
});

describe('limitToStaged (AUT-3293)', () => {
  it('limits the job receipts to the tote and leaves free stock alone', () => {
    const limited = limitToStaged(
      [{ ...receipt('free', 'BIN', 6), free: true }, receipt('job', 'T', 4)],
      new Decimal(1),
    );

    expect(limited.map((entry) => entry.open.toString())).toEqual(['6', '1']);
  });
});
