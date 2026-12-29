import { Prisma } from '@prisma/client';

import Decimal = Prisma.Decimal;

export type BinQuantity = { locationId: string; quantity: Decimal };

export type PickBinPlan = {
  locationId: string;
  /** Taken from this bin when the pick names none. */
  planned: Decimal;
  /** The most this line can take from the bin: its own open reservation there plus free stock. */
  available: Decimal;
};

/**
 * Pure function. Splits a line's pickable quantity over bins in the order the pick books it: open reservations
 * first (oldest first), then free stock in the given bin order. `free` is shared by the lines of one article and
 * is reduced by what this line takes. Bins with planned quantity come first.
 */
export function planLineBins(
  reserved: readonly BinQuantity[],
  free: Map<string, Decimal>,
  quantity: Decimal,
): PickBinPlan[] {
  const bins = new Map<string, PickBinPlan>();
  const binOf = (locationId: string): PickBinPlan => {
    const bin = bins.get(locationId) ?? {
      locationId,
      planned: new Decimal(0),
      available: free.get(locationId) ?? new Decimal(0),
    };
    bins.set(locationId, bin);
    return bin;
  };
  let remaining = quantity;
  const take = (locationId: string, limit: Decimal): Decimal => {
    const taken = Decimal.max(Decimal.min(remaining, limit), 0);
    const bin = binOf(locationId);
    bin.planned = bin.planned.add(taken);
    remaining = remaining.sub(taken);
    return taken;
  };
  for (const slice of reserved) {
    const bin = binOf(slice.locationId);
    bin.available = bin.available.add(slice.quantity);
    take(slice.locationId, slice.quantity);
  }
  for (const [locationId, left] of free) {
    free.set(locationId, left.sub(take(locationId, left)));
  }
  return [...bins.values()]
    .filter((bin) => bin.available.gt(0))
    .sort((a, b) => Number(b.planned.gt(0)) - Number(a.planned.gt(0)));
}
