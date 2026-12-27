import { describe, expect, it, jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import { listingPriceWarnings } from './vehicle-listing-price-check.js';

const money = (value: number) => new Prisma.Decimal(value);

/** A car bought for `einstand`, in Austria (20 %). */
function db(einstand: number, taxBasis: string | null = 'DEALER_MARGIN') {
  return {
    vehicleLedgerEntry: {
      findMany: jest.fn<() => Promise<object[]>>().mockResolvedValue([
        {
          entry_type: 'PURCHASE',
          amount: money(einstand),
          createdAt: new Date(0),
          reversal_of_id: null,
          vehicle_sale_id: null,
          vehicle_purchase_id: 'p1',
        },
      ]),
    },
    vehiclePurchase: {
      findFirst: jest
        .fn<() => Promise<object>>()
        .mockResolvedValue({ tax_basis: taxBasis }),
    },
    site: {
      findFirst: jest
        .fn<() => Promise<object>>()
        .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
    },
  } as never;
}

function warnings(
  price: number,
  savedPrice: number | null,
  options: { canReadCost?: boolean; taxScheme?: string } = {},
) {
  return listingPriceWarnings(db(11200.5), {
    tenantId: 't1',
    siteId: 's1',
    stockPurchaseId: 'p1',
    vehicle: {
      id: 'v1',
      tax_scheme: (options.taxScheme ?? 'MARGIN') as never,
      inventory_role: 'USED',
    },
    price: money(price),
    savedPrice: savedPrice === null ? null : money(savedPrice),
    canReadCost: options.canReadCost ?? true,
  });
}

describe('listingPriceWarnings', () => {
  it('asks for a large change below cost', async () => {
    await expect(warnings(500, 15990.5)).resolves.toEqual([
      'LARGE_CHANGE',
      'BELOW_COST',
    ]);
  });

  it('says only "below floor" without the cost permission', async () => {
    await expect(
      warnings(500, 15990.5, { canReadCost: false }),
    ).resolves.toEqual(['LARGE_CHANGE', 'BELOW_FLOOR']);
  });

  it.each([
    [12000, 15000, []],
    [11999, 15000, ['LARGE_CHANGE']],
    [18000, 15000, []],
    [18001, 15000, ['LARGE_CHANGE']],
  ])('asks only above 20 %%: %d from %d', async (price, saved, expected) => {
    await expect(warnings(price, saved)).resolves.toEqual(expected);
  });

  it('checks a first price against the cost only', async () => {
    await expect(warnings(15990, null)).resolves.toEqual([]);
    await expect(warnings(11000, null)).resolves.toEqual(['BELOW_COST']);
  });

  it('counts the net price of a car taxed with VAT', async () => {
    await expect(
      warnings(12000, null, { taxScheme: 'STANDARD' }),
    ).resolves.toEqual(['BELOW_COST']);
  });

  it('asks nothing for the saved price again', async () => {
    await expect(warnings(500, 500)).resolves.toEqual([]);
  });
});
