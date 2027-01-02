import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  actualValueToStore,
  claimTradeInExcess,
  splitTradeInValue,
} from './trade-in-actual-value.js';

const d = (value: number) => new Prisma.Decimal(value);

describe('AUT-4240 trade-in actual value', () => {
  it.each([
    [undefined, null],
    [5000, null],
    [4000, '4000'],
  ])('stores %s on an allowance of 5000 as %s', (actual, stored) => {
    expect(actualValueToStore(actual, d(5000))?.toString() ?? null).toBe(
      stored,
    );
  });

  it('refuses a value above the allowance', () => {
    expect(() => actualValueToStore(5001, d(5000))).toThrow(
      'cannot exceed the trade-in allowance',
    );
  });

  // A value agreed anew below the actual one (AUT-4602) is the purchase price again.
  it.each([
    [5000, 4000, '4000', '1000'],
    [4500, 4000, '4000', '500'],
    [3000, 4000, '3000', '0'],
    [5000, null, '5000', '0'],
  ])('splits %s with actual value %s', (agreed, actual, taxPrice, excess) => {
    const split = splitTradeInValue(
      d(agreed),
      actual === null ? null : d(actual),
    );
    expect(split.taxPrice.toString()).toBe(taxPrice);
    expect(split.excess.toString()).toBe(excess);
  });

  function db(country: 'AT' | 'DE', actual: number | null) {
    return {
      site: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ legal_entity: { country_iso: country } }),
      },
      vehiclePurchase: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'p',
          purchase_price: d(5000),
          trade_in_actual_value: actual === null ? null : d(actual),
        }),
        updateMany: vi.fn(),
      },
    };
  }
  const scope = { tenantId: 't', siteId: 's', standard: false };
  const ledger = { append: vi.fn() };
  beforeEach(() => {
    ledger.append.mockReset();
  });

  it('takes the excess off an AT margin sale', async () => {
    const tx = db('AT', 4000);
    const excess = await claimTradeInExcess(tx as never, ledger, scope, 'p');
    expect(excess.toString()).toBe('1000');
    expect(tx.vehiclePurchase.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['a DE sale', 'DE', false],
    ['a sale with shown VAT', 'AT', true],
  ] as const)(
    'drops the stored value on %s',
    async (_name, country, standard) => {
      const tx = db(country, 4000);
      const excess = await claimTradeInExcess(
        tx as never,
        ledger,
        { ...scope, standard },
        'p',
      );
      expect(excess.toString()).toBe('0');
      expect(tx.vehiclePurchase.updateMany).toHaveBeenCalledWith({
        where: { id: 'p', tenant_id: 't' },
        data: { trade_in_actual_value: null },
      });
    },
  );

  it('reads nothing without a trade-in', async () => {
    const tx = db('AT', 4000);
    const excess = await claimTradeInExcess(tx as never, ledger, scope, null);
    expect(excess.toString()).toBe('0');
    expect(tx.vehiclePurchase.findFirst).not.toHaveBeenCalled();
  });

  const receivedAt = new Date('2020-01-01T10:00:00.000Z');
  function receivedDb(sold: boolean) {
    const tx = db('AT', 4000);
    tx.vehiclePurchase.findFirst.mockResolvedValue({
      id: 'p',
      status: 'RECEIVED',
      vehicle_id: 'v',
      purchase_price: d(5000),
      trade_in_actual_value: d(4000),
    });
    return {
      ...tx,
      vehicleLedgerEntry: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({ createdAt: receivedAt })
          .mockResolvedValueOnce(sold ? { id: 'sale-row' } : null)
          .mockResolvedValueOnce({ createdAt: receivedAt }),
      },
    };
  }

  it('books the excess of a received car back to its purchase price, in the same stock cycle', async () => {
    const tx = receivedDb(false);
    await claimTradeInExcess(
      tx as never,
      ledger,
      { ...scope, standard: true },
      'p',
    );
    expect(
      ledger.append.mock.calls.map(([row]) => [
        row.entryType,
        row.amount.toString(),
        row.createdAt,
        row.keepStockCost,
      ]),
    ).toEqual([
      ['PURCHASE', '1000', receivedAt, true],
      ['ADJUSTMENT', '-1000', receivedAt, true],
    ]);
  });

  it('refuses to drop the value once the traded-in car is sold', async () => {
    const tx = receivedDb(true);
    await expect(
      claimTradeInExcess(
        tx as never,
        ledger,
        { ...scope, standard: true },
        'p',
      ),
    ).rejects.toMatchObject({
      response: { code: 'VEHICLE_TRADE_IN_ACTUAL_VALUE_CAR_SOLD' },
    });
    expect(ledger.append).not.toHaveBeenCalled();
    expect(tx.vehiclePurchase.updateMany).not.toHaveBeenCalled();
  });
});
