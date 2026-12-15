import { Prisma } from '@prisma/client';

export type PrimaryLocationStock = {
  location_id: string;
  quantity_on_hand: Prisma.Decimal | number | string;
  quantity_reserved: Prisma.Decimal | number | string;
  location: { code: string; name: string };
};

export type PrimaryStockLocation = {
  /** "Code — Name" of the bin with the most available stock. */
  label: string;
  /** Available quantity on that bin. */
  quantity: number;
  /** Number of further bins that hold available stock. */
  more: number;
};

function available(stock: PrimaryLocationStock): Prisma.Decimal {
  return new Prisma.Decimal(stock.quantity_on_hand).sub(
    stock.quantity_reserved,
  );
}

/**
 * One rule for the parts list and Ctrl+K: the bin with the most available
 * stock (ties: lowest location id), plus the count of other bins with stock.
 * With `scopeLocationIds` only bins inside that set count (warehouse filter).
 * Bins without available stock are only shown when no bin has any.
 */
export function pickPrimaryStockLocation(
  stocks: readonly PrimaryLocationStock[],
  scopeLocationIds?: ReadonlySet<string>,
): PrimaryStockLocation | null {
  const candidates = scopeLocationIds
    ? stocks.filter((stock) => scopeLocationIds.has(stock.location_id))
    : stocks;
  const withStock = candidates
    .map((stock) => ({ stock, available: available(stock) }))
    .filter((entry) => entry.available.gt(0))
    .sort(
      (a, b) =>
        b.available.comparedTo(a.available) ||
        a.stock.location_id.localeCompare(b.stock.location_id),
    );
  const primary =
    withStock[0] ??
    [...candidates]
      .sort((a, b) => a.location_id.localeCompare(b.location_id))
      .map((stock) => ({ stock, available: available(stock) }))[0];
  if (!primary) return null;
  const { code, name } = primary.stock.location;
  return {
    label: `${code} — ${name}`,
    quantity: Math.max(primary.available.toNumber(), 0),
    more: Math.max(withStock.length - 1, 0),
  };
}
