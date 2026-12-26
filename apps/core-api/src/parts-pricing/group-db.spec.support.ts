import { jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import type { PricingDb } from './parts-pricing.load.js';
import { pricedCatalogRows } from './parts-pricing.spec.support.js';

const rule = (id: string, discount: number) => ({
  id: `rule-${id}`,
  sequence: 10,
  name: `Rule ${id}`,
  brand_id: null,
  parts_group_id: null,
  revenue_group_id: null,
  range_basis: null,
  range_min: null,
  range_max: null,
  valid_from: null,
  valid_to: null,
  basis: 'SALES_PRICE',
  price_list_id: null,
  markup_percent: new Prisma.Decimal(0),
  discount_percent: new Prisma.Decimal(discount),
});

/** Group `id` -> the line discount its only rule gives. */
const GROUPS: Record<string, number> = { WERK: 10, FLEET: 20, MAKE: 30 };

type Payer = { brand_id: number | null; parts_price_group_id: string | null };

/** A database for the pricing loader: every part costs 50.00; group ids are the group codes. */
export function groupPricingDb(world: {
  /** Customer id -> group id. */
  customers?: Record<string, string | null>;
  payers?: Payer[];
  vehicleMake?: number | null;
}): PricingDb {
  const find = (answer: (args: { where: { id?: string } }) => unknown) =>
    jest.fn((args: { where: { id?: string } }) =>
      Promise.resolve(answer(args)),
    );
  return {
    catalogItem: {
      findMany: jest.fn((args: { where: { id: { in: string[] } } }) =>
        Promise.resolve(pricedCatalogRows(args.where, '50.00')),
      ),
    },
    customer: {
      findFirst: find(({ where }) => ({
        parts_price_group_id: world.customers?.[where.id!] ?? null,
      })),
    },
    costBearerPayer: { findMany: find(() => world.payers ?? []) },
    partsPriceGroup: {
      findFirst: find(({ where }) => ({
        code: where.id,
        rules: [rule(where.id!, GROUPS[where.id!])],
      })),
    },
    partsPriceListItem: { findMany: find(() => []) },
    site: { findFirst: find(() => null) },
    vehicle: {
      findFirst: find(() => ({ make_brand_id: world.vehicleMake ?? null })),
    },
  } as unknown as PricingDb;
}
