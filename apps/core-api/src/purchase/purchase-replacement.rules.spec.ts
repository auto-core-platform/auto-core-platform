import { Prisma } from '@prisma/client';
import {
  needsPriceChoice,
  replacementLinePrices,
  shareOfQuantity,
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
