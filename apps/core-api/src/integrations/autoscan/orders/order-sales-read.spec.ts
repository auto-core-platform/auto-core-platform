import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { lineStorages } from './order-sales-read.js';

const d = (value: number) => new Prisma.Decimal(value);
const bin = (code: string, quantity: number) => ({
  code,
  name: code,
  quantity: d(quantity),
});
const held = (code: string, quantity: number) => ({
  quantity: d(quantity),
  location: { code, name: code },
});
const listed = (storages: ReturnType<typeof lineStorages>) =>
  storages.map((s) => [s.code, s.quantity.toNumber()]);

describe('scanner bins of a sales order line (AUT-3363)', () => {
  it('names the held bin although nothing is free there', () => {
    expect(listed(lineStorages([held('R-12', 5)], []))).toEqual([['R-12', 5]]);
  });

  it('puts the held bins first and adds what is free in the same bin', () => {
    const storages = lineStorages(
      [held('R-12', 1), held('R-12', 2)],
      [bin('A-1', 9), bin('R-12', 2)],
    );

    expect(listed(storages)).toEqual([
      ['R-12', 5],
      ['A-1', 9],
    ]);
  });

  it('offers the free bins when the line holds nothing', () => {
    expect(listed(lineStorages([], [bin('A-1', 4)]))).toEqual([['A-1', 4]]);
  });
});
