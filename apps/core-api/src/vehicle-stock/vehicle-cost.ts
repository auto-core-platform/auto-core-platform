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
  posting_date: Date;
  reversal_of_id: string | null;
};

/**
 * Cost basis of the current stock cycle (AUT-2946). A vehicle in stock counts the rows since
 * `stock_received_at`; a sold vehicle has none, so the cycle starts at its latest take-back
 * (reversing SALE row), or at the beginning when it was never taken back.
 */
export function costBasisOfCurrentCycle(
  entries: CycleEntry[],
  stockReceivedAt: Date | null,
): Prisma.Decimal {
  let since = stockReceivedAt;
  if (!since) {
    for (const entry of entries) {
      if (
        entry.entry_type === 'SALE' &&
        entry.reversal_of_id !== null &&
        (!since || entry.posting_date > since)
      ) {
        since = entry.posting_date;
      }
    }
  }
  const from = since;
  return costBasis(
    from ? entries.filter((entry) => entry.posting_date >= from) : entries,
  );
}
