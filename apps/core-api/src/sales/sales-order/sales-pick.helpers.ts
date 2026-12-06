import { Prisma } from '@prisma/client';

import Decimal = Prisma.Decimal;

export const PICK_LOCATION_SHORT = 'KOM';
export const PICK_LOCATION_LABEL = 'Kommissionierplatz';

export interface PickCandidate {
  locationId: string;
  code: string;
  free: Prisma.Decimal;
}

export interface PickAllocation {
  locationId: string;
  quantity: Prisma.Decimal;
}

/** Open quantity of a pick: what is still reserved on the pick location. */
export function openPickQuantity(pick: {
  quantity: Prisma.Decimal;
  released_quantity: Prisma.Decimal;
  consumed_quantity: Prisma.Decimal;
}): Prisma.Decimal {
  return new Decimal(pick.quantity)
    .sub(pick.released_quantity)
    .sub(pick.consumed_quantity);
}

/**
 * Source bin order (ADR-0044 section 10): an explicitly chosen bin, the item's default bin,
 * then the other bins by free quantity (most first) and code. Only free stock is taken,
 * so stock reserved for another order is never touched.
 * Returns null when the free stock cannot cover the quantity.
 */
export function planPickAllocation(
  candidates: readonly PickCandidate[],
  quantity: Prisma.Decimal,
  preferredLocationIds: ReadonlyArray<string | null>,
): PickAllocation[] | null {
  const rank = (locationId: string): number => {
    const index = preferredLocationIds.indexOf(locationId);
    return index === -1 ? preferredLocationIds.length : index;
  };
  const ordered = candidates
    .filter((candidate) => candidate.free.gt(0))
    .sort(
      (a, b) =>
        rank(a.locationId) - rank(b.locationId) ||
        (rank(a.locationId) === preferredLocationIds.length
          ? b.free.comparedTo(a.free) || a.code.localeCompare(b.code)
          : 0),
    );
  const plan: PickAllocation[] = [];
  let remaining = quantity;
  for (const candidate of ordered) {
    if (remaining.lte(0)) break;
    const take = Decimal.min(candidate.free, remaining);
    plan.push({ locationId: candidate.locationId, quantity: take });
    remaining = remaining.sub(take);
  }
  return remaining.gt(0) ? null : plan;
}
