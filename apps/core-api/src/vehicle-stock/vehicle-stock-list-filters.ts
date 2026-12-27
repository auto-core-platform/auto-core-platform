import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  loadStockDraftSearchValues,
  stockMakeWhere,
} from './vehicle-stock-search.js';

/** Query parameters of the stock list next to search and status (AUT-3603). */
export type VehicleStockListFilterParams = {
  make?: string;
  price_max?: string;
  standing_days_over?: string;
};

/** Sort by the asking price: the gross price of the newest listing, which no column of the vehicle holds. */
export const LISTING_PRICE_SORT = 'listing_price';

const DAY_MS = 86_400_000;
/** About 270 years; keeps the cutoff a valid date. */
const MAX_STANDING_DAYS = 100_000;

const NEWEST_LISTING_PRICE = {
  id: true,
  listings: {
    select: { price_gross_eur: true },
    orderBy: { createdAt: 'desc' },
    take: 1,
  },
} as const;

type PricedVehicle = { id: string; price: number | null };
export type VehicleReader = {
  vehicle: Pick<Prisma.TransactionClient['vehicle'], 'findMany'>;
};

function parseBound(name: string, value?: string): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new BadRequestException({
      code: 'VEHICLE_STOCK_FILTER_INVALID',
      message: `Invalid ${name}`,
    });
  }
  return parsed;
}

/** The stored makes of the already scoped rows, to compare them without accents. */
const DISTINCT_MAKES = {
  select: { make: true },
  distinct: ['make' as const],
};

function andWhere<T>(existing: T | T[] | undefined, condition: T): T[] {
  return [existing ?? []].flat().concat(condition) as T[];
}

/**
 * "Standtage über N" counts whole days like the list column does: a car matches from N+1 full days
 * after its receipt on.
 */
function standingWhere(daysOver?: number, now = Date.now()) {
  if (daysOver === undefined) return {};
  const days = Math.min(Math.floor(daysOver), MAX_STANDING_DAYS) + 1;
  return { stock_received_at: { lte: new Date(now - days * DAY_MS) } };
}

async function readPrices(
  db: VehicleReader,
  where: Prisma.VehicleWhereInput,
): Promise<PricedVehicle[]> {
  const rows = await db.vehicle.findMany({
    where,
    select: NEWEST_LISTING_PRICE,
  });
  return rows.map(({ id, listings }) => {
    const price = listings[0]?.price_gross_eur;
    return { id, price: price == null ? null : Number(price) };
  });
}

/** Adds the list filters to the tenant- and site-scoped vehicle filter. */
export async function applyVehicleListFilters(
  db: VehicleReader,
  where: Prisma.VehicleWhereInput,
  params: VehicleStockListFilterParams,
): Promise<Prisma.VehicleWhereInput> {
  const priceMax = parseBound('price_max', params.price_max);
  const make = params.make?.trim();
  const filtered: Prisma.VehicleWhereInput = {
    ...where,
    ...(make
      ? {
          AND: andWhere(
            where.AND,
            stockMakeWhere(
              make,
              await db.vehicle.findMany({ where, ...DISTINCT_MAKES }),
            ),
          ),
        }
      : {}),
    ...standingWhere(
      parseBound('standing_days_over', params.standing_days_over),
    ),
  };
  if (priceMax === undefined) return filtered;
  const priced = await readPrices(db, filtered);
  const ids = priced
    .filter(({ price }) => price !== null && price <= priceMax)
    .map(({ id }) => id);
  return { ...filtered, id: { in: ids } };
}

/** Drafts have neither a price nor a receipt date, so both filters leave none of them. */
export async function applyDraftListFilters(
  db: Parameters<typeof loadStockDraftSearchValues>[0],
  where: Prisma.VehiclePurchaseWhereInput,
  params: VehicleStockListFilterParams,
  scope: { tenantId: string; siteId: string },
): Promise<Prisma.VehiclePurchaseWhereInput> {
  if (params.price_max || params.standing_days_over) {
    return { ...where, id: { in: [] } };
  }
  const make = params.make?.trim();
  if (!make) return where;
  const values = await loadStockDraftSearchValues(
    db,
    make,
    scope.tenantId,
    scope.siteId,
  );
  return {
    ...where,
    AND: andWhere(where.AND, stockMakeWhere(make, values)),
  };
}

/** Cursor tokens are bound to the filters; unset ones stay out so the hash of a plain list is unchanged. */
export function listFilterContext(
  params: VehicleStockListFilterParams,
): Record<string, string> {
  const entries = {
    make: params.make?.trim(),
    price_max: params.price_max,
    standing_days_over: params.standing_days_over,
  };
  return Object.fromEntries(
    Object.entries(entries).filter((entry): entry is [string, string] =>
      Boolean(entry[1]),
    ),
  );
}

/** Cars without a price come last in both directions; equal prices keep a stable order by id. */
function comparePrices(factor: 1 | -1) {
  return (a: PricedVehicle, b: PricedVehicle): number => {
    if (a.price !== b.price) {
      if (a.price === null) return 1;
      if (b.price === null) return -1;
      return (a.price - b.price) * factor;
    }
    return a.id.localeCompare(b.id);
  };
}

/** Ids of one offset page in price order. */
export async function priceSortedIds(
  db: VehicleReader,
  where: Prisma.VehicleWhereInput,
  direction: 'asc' | 'desc',
  window: { skip: number; take: number },
): Promise<string[]> {
  const priced = await readPrices(db, where);
  return priced
    .sort(comparePrices(direction === 'desc' ? -1 : 1))
    .slice(window.skip, window.skip + window.take)
    .map(({ id }) => id);
}
