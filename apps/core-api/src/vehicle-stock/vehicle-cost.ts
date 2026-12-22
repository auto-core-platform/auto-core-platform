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

type PurchaseCycleEntry = CycleEntry & { vehicle_sale_id: string | null };

/**
 * Cost basis of the current stock cycle (AUT-2946). A vehicle in stock counts the rows since
 * `stock_received_at`; a sold vehicle has none, so the cycle starts at its latest take-back
 * (reversing SALE row), or at the beginning when it was never taken back.
 */
export function costBasisOfCurrentCycle(
  entries: CycleEntry[],
  stockReceivedAt: Date | null,
): Prisma.Decimal {
  return costBasis(entriesOfCurrentCycle(entries, stockReceivedAt));
}

function entriesOfCurrentCycle<Entry extends CycleEntry>(
  entries: Entry[],
  stockReceivedAt: Date | null,
): Entry[] {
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
  return from ? entries.filter((entry) => entry.posting_date >= from) : entries;
}

/**
 * Einkaufspreis of the current stock cycle: the only amount the margin VAT deducts (AUT-3568).
 * Workshop and external costs never count. `null` when no purchase price is recorded.
 */
export function taxPurchasePrice(
  entries: PurchaseCycleEntry[],
  stockReceivedAt: Date | null,
): Prisma.Decimal | null {
  return purchasePriceWithin(
    entries,
    entriesOfCurrentCycle(entries, stockReceivedAt),
  );
}

/** Einkaufspreis of the stock cycle that `saleId` closed. */
export function taxPurchasePriceOfSale(
  entries: PurchaseCycleEntry[],
  saleId: string,
): Prisma.Decimal | null {
  const sold = entries.find(
    (entry) =>
      entry.entry_type === 'SALE' &&
      entry.reversal_of_id === null &&
      entry.vehicle_sale_id === saleId,
  );
  if (!sold) return null;
  let previous: PurchaseCycleEntry | undefined;
  for (const entry of entries) {
    if (
      entry.entry_type === 'SALE' &&
      entry.posting_date < sold.posting_date &&
      (!previous || entry.posting_date > previous.posting_date)
    ) {
      previous = entry;
    }
  }
  const cycle = entries.filter(
    (entry) =>
      entry.posting_date <= sold.posting_date &&
      (!previous ||
        entry.posting_date > previous.posting_date ||
        // A take-back starts the next cycle with rows posted at the same instant.
        (previous.reversal_of_id !== null &&
          entry.posting_date >= previous.posting_date)),
  );
  return purchasePriceWithin(entries, cycle);
}

function purchasePriceWithin(
  all: PurchaseCycleEntry[],
  cycle: PurchaseCycleEntry[],
): Prisma.Decimal | null {
  const purchases = cycle.filter((entry) => entry.entry_type === 'PURCHASE');
  if (purchases.length > 0) return costBasis(purchases);
  // Take-backs booked before AUT-3568 carried purchase and costs back in one ADJUSTMENT row;
  // the purchase price is then the one of the reversed sale's own cycle.
  const carriedBack = cycle.find(
    (entry) =>
      entry.entry_type === 'ADJUSTMENT' &&
      entry.vehicle_sale_id !== null &&
      entry.reversal_of_id === null,
  );
  return carriedBack?.vehicle_sale_id
    ? taxPurchasePriceOfSale(all, carriedBack.vehicle_sale_id)
    : null;
}
