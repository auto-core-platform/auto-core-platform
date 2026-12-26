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
        findFirst: jest
          .fn()
          .mockResolvedValue({ legal_entity: { country_iso: country } }),
      },
      vehiclePurchase: {
        findFirst: jest.fn().mockResolvedValue({
          purchase_price: d(5000),
          trade_in_actual_value: actual === null ? null : d(actual),
        }),
        updateMany: jest.fn(),
      },
    };
  }
  const scope = { tenantId: 't', siteId: 's', standard: false };

  it('takes the excess off an AT margin sale', async () => {
    const tx = db('AT', 4000);
    const excess = await claimTradeInExcess(tx as never, scope, 'p');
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
        { ...scope, standard },
        'p',
      );
      expect(excess.toString()).toBe('0');
      expect(tx.vehiclePurchase.updateMany).toHaveBeenCalledWith({
        where: { id: 'p', tenant_id: 't', site_id: 's' },
        data: { trade_in_actual_value: null },
      });
    },
  );

  it('reads nothing without a trade-in', async () => {
    const tx = db('AT', 4000);
    const excess = await claimTradeInExcess(tx as never, scope, null);
    expect(excess.toString()).toBe('0');
    expect(tx.vehiclePurchase.findFirst).not.toHaveBeenCalled();
  });
});
