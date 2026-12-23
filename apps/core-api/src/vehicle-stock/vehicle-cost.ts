import { Prisma } from '@prisma/client';

const COST_BASIS_TYPES = new Set(['PURCHASE', 'WORKSHOP_COST', 'ADJUSTMENT']);

export function costBasis(
  entries: Array<{ entry_type: string; amount: Prisma.Decimal }>,
): Prisma.Decimal {
  return entries.reduce((sum, entry) => {
    if (!COST_BASIS_TYPES.has(entry.entry_type)) {
      return sum;
    }
    return sum.add(entry.amount);
  }, new Prisma.Decimal(0));
}

export function marginVatGross(
  salePrice: Prisma.Decimal,
  basis: Prisma.Decimal,
  taxRatePercent: Prisma.Decimal,
): Prisma.Decimal {
  const margin = salePrice.sub(basis);
  if (margin.lte(0)) {
    return new Prisma.Decimal(0);
  }
  return margin
    .mul(taxRatePercent)
    .div(taxRatePercent.add(100))
    .toDecimalPlaces(2);
}

type CycleEntry = {
  entry_type: string;
  amount: Prisma.Decimal;
  createdAt: Date;
  reversal_of_id: string | null;
};

/** A stock receipt (PURCHASE) or a take-back (reversing SALE row) opens a new stock cycle. */
function opensStockCycle(entry: CycleEntry): boolean {
  return (
    entry.entry_type === 'PURCHASE' ||
    (entry.entry_type === 'SALE' && entry.reversal_of_id !== null)
  );
}

/**
 * Cost basis of the current stock cycle (AUT-2946, AUT-3569): every row booked since the latest
 * acquisition, whatever its posting date. A date-only cost of the receipt day, or a transport of the
 * day before, belongs to that acquisition; rows of an earlier one were booked before it.
 */
export function costBasisOfCurrentCycle(entries: CycleEntry[]): Prisma.Decimal {
  let openedAt: Date | null = null;
  for (const entry of entries) {
    if (opensStockCycle(entry) && (!openedAt || entry.createdAt > openedAt)) {
      openedAt = entry.createdAt;
    }
  }
  const from = openedAt;
  return costBasis(
    from ? entries.filter((entry) => entry.createdAt >= from) : entries,
  );
}
