import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  movedDiscount,
  needsPriceChoice,
  replacementLinePrices,
  shareOfQuantity,
  splitFlatDiscount,
  successorChain,
} from './purchase-replacement.rules.js';

const d = (value: number | string) => new Prisma.Decimal(value);
const part = (quantity: number, listPrice: number) => ({
  quantity: d(quantity),
  listPrice: d(listPrice),
});

describe('purchase replacement rules', () => {
  const next = (links: Record<string, string>) => (id: string) =>
    Promise.resolve(links[id] ?? null);

  it('gives the replaced units their part of a flat discount', () => {
    expect(movedDiscount(d(50), d(6), d(10)).toString()).toBe('30');
    expect(movedDiscount(d(50), d(12), d(10)).toString()).toBe('50');
  });

  it.each([
    ['by line amount to the cent', 10, [20, 20, 20], ['3.33', '3.34', '3.33']],
    ['only as far as the lines cost', 50, [30, 0], ['30', '0']],
    ['not at all on free lines', 50, [0], ['0']],
  ])('splits a flat discount %s', (_, discount, amounts, shares) => {
    expect(splitFlatDiscount(d(discount), amounts.map(d)).map(String)).toEqual(
      shares,
    );
  });

  it('follows the successor chain to its end', async () => {
    await expect(
      successorChain('a', next({ a: 'b', b: 'c' })),
    ).resolves.toEqual(['a', 'b', 'c']);
  });

  it('stops on a circle', async () => {
    await expect(
      successorChain('a', next({ a: 'b', b: 'a' })),
    ).resolves.toEqual(['a', 'b']);
  });

  it('asks for a price only without approval, without a choice and when dearer', () => {
    const dearer = { agreedTotal: d(80), parts: [part(1, 95)] };
    expect(needsPriceChoice({ ...dearer, approved: false })).toBe(true);
    expect(needsPriceChoice({ ...dearer, approved: true })).toBe(false);
    expect(
      needsPriceChoice({ ...dearer, approved: false, decision: 'KEEP' }),
    ).toBe(false);
    expect(
      needsPriceChoice({
        agreedTotal: d(80),
        parts: [part(1, 70)],
        approved: false,
      }),
    ).toBe(false);
  });

  it('keeps the agreed value on the first part and records the list price', () => {
    const prices = replacementLinePrices(
      { agreedTotal: d(80), parts: [part(2, 50), part(2, 5)], approved: true },
      d(80),
    );
    expect(prices.map((p) => p.unitPrice.toString())).toEqual(['40', '0']);
    expect(prices[0].listPrice?.toString()).toBe('55');
    expect(prices[1].listPrice).toBeNull();
  });

  it('never rounds the kept price up', () => {
    const [price] = replacementLinePrices(
      { agreedTotal: d(100), parts: [part(3, 40)], approved: true },
      d(100),
    );
    expect(price.unitPrice.toString()).toBe('33.33');
  });

  it('takes the list prices when the clerk chose the new price', () => {
    const [price] = replacementLinePrices(
      {
        agreedTotal: d(80),
        parts: [part(1, 95)],
        approved: false,
        decision: 'NEW',
      },
      d(80),
    );
    expect(price.unitPrice.toString()).toBe('95');
    expect(price.listPrice).toBeNull();
    expect(price.changed).toBe(true);
  });

  it('splits a part quantity by the moved units', () => {
    expect(shareOfQuantity(d(4), d(1), d(2)).toString()).toBe('2');
  });
});
