import { Prisma } from '@prisma/client';
import { isBelowCost } from '../../parts-pricing/resolve-parts-price.js';

/** What the flag needs of the part: load it with the line, it never leaves the server from here. */
export const LINE_COST_SELECT = {
  select: { cost_price: true },
} as const;

type CostedLine = {
  quantity: Prisma.Decimal;
  total: Prisma.Decimal;
  catalog_item?: { cost_price: Prisma.Decimal | null } | null;
};

/** AUT-3378: the net value of the line, after its discount, is under the cost of the part. */
function isLineBelowCost(line: CostedLine): boolean {
  const cost = line.catalog_item?.cost_price;
  if (!cost) return false;
  const netUnitPrice = line.total.div(line.quantity);
  return isBelowCost(netUnitPrice, new Prisma.Decimal(0), cost);
}

/** Adds the yes/no flag to a line that keeps its part (the purchase price interceptor strips the cost). */
export function flagBelowCost<T extends CostedLine>(line: T) {
  return { ...line, below_cost: isLineBelowCost(line) };
}

/** The same flag for a response that has no part on its lines: the part was loaded for the flag only. */
export function toFlaggedLines<T extends CostedLine>(lines: readonly T[]) {
  return lines.map(({ catalog_item, ...line }) => ({
    ...line,
    below_cost: isLineBelowCost({ ...line, catalog_item }),
  }));
}
