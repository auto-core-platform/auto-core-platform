import { Prisma } from '@prisma/client';

// AUT-4605: a correction is purchase price; COST_OF_SALE_CORRECTION only moves a sold car's result.
const PURCHASE_PRICE_TYPES = new Set(['PURCHASE', 'PURCHASE_CORRECTION']);
const COST_BASIS_TYPES = new Set([
  ...PURCHASE_PRICE_TYPES,
  'WORKSHOP_COST',
  'ADJUSTMENT',
]);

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

/**
 * A stock receipt (PURCHASE) or a take-back (reversing SALE row) opens a new stock cycle. A negative
 * PURCHASE row that reverses nothing is a value correction of the open cycle (AUT-4602).
 */
export function opensStockCycle(entry: CycleEntry): boolean {
  return (
    (entry.entry_type === 'PURCHASE' &&
      (entry.reversal_of_id !== null || !entry.amount.isNegative())) ||
    (entry.entry_type === 'SALE' && entry.reversal_of_id !== null)
  );
}

type PurchaseCycleEntry = CycleEntry & { vehicle_sale_id: string | null };

/**
 * The rows booked since the latest acquisition, whatever their posting date. A date-only cost of the
 * receipt day, or a transport of the day before, belongs to that acquisition; rows of an earlier one
 * were booked before it.
 */
function entriesOfCurrentCycle<Entry extends CycleEntry>(
  entries: Entry[],
): Entry[] {
  let openedAt: Date | null = null;
  for (const entry of entries) {
    if (opensStockCycle(entry) && (!openedAt || entry.createdAt > openedAt)) {
      openedAt = entry.createdAt;
    }
  }
  const from = openedAt;
  return from ? entries.filter((entry) => entry.createdAt >= from) : entries;
}

/**
 * When the car's current purchase was received: the latest first receipt row of any purchase document.
 * A take-back or a price correction is no new purchase (AUT-3580).
 */
export function currentPurchaseReceivedAt(
  receipts: Array<{ vehicle_purchase_id: string | null; createdAt: Date }>,
): Date | null {
  const first = new Map<string, Date>();
  for (const { vehicle_purchase_id: id, createdAt } of receipts) {
    if (!id) continue;
    const known = first.get(id);
    if (!known || createdAt < known) first.set(id, createdAt);
  }
  return [...first.values()].reduce<Date | null>(
    (latest, date) => (!latest || date > latest ? date : latest),
    null,
  );
}

/** Cost basis of the current stock cycle (AUT-2946, AUT-3569). */
export function costBasisOfCurrentCycle(entries: CycleEntry[]): Prisma.Decimal {
  return costBasis(entriesOfCurrentCycle(entries));
}

/**
 * Einkaufspreis of the current stock cycle: the only amount the margin VAT deducts (AUT-3568).
 * Workshop and external costs never count. `null` when no purchase price is recorded.
 */
export function taxPurchasePrice(
  entries: PurchaseCycleEntry[],
): Prisma.Decimal | null {
  return purchasePriceWithin(entries, entriesOfCurrentCycle(entries));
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
  const bookedUntilSale = entries.filter(
    (entry) => entry.createdAt <= sold.createdAt,
  );
  return purchasePriceWithin(entries, entriesOfCurrentCycle(bookedUntilSale));
}

function purchasePriceWithin(
  all: PurchaseCycleEntry[],
  cycle: PurchaseCycleEntry[],
): Prisma.Decimal | null {
  const purchases = cycle.filter((entry) =>
    PURCHASE_PRICE_TYPES.has(entry.entry_type),
  );
  if (purchases.length > 0) {
    // A cancelled intake (AUT-3576) leaves only its negative counter row: no purchase price.
    const price = costBasis(purchases);
    return price.gt(0) ? price : null;
  }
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
