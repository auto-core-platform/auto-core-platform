import {
  Prisma,
  VehicleAcquisitionKind,
  VehicleLedgerEntryType,
  VehiclePurchaseStatus,
  type VehicleInventoryRole,
  type VehicleStockStatus,
} from '@prisma/client';
import { costBasisOfCurrentCycle, opensStockCycle } from './vehicle-cost.js';
import { isUnpricedOpening } from './vehicle-stock-reports.missing-cost.js';

/**
 * AUT-3608: what the dealer stock looked like on a past day, rebuilt from the purchases and the vehicle
 * ledger. Everything here is pure; `cutoff` is the first instant after that day.
 */

export type AsOfLedgerRow = {
  entry_type: VehicleLedgerEntryType;
  amount: Prisma.Decimal;
  posting_date: Date;
  createdAt: Date;
  reversal_of_id: string | null;
  vehicle_purchase_id: string | null;
};

export type AsOfPurchase = {
  id: string;
  status: VehiclePurchaseStatus;
  acquisition_kind: VehicleAcquisitionKind;
  received_at: Date | null;
  payable_cancelled_at: Date | null;
  updatedAt: Date;
};

type StockEvent = { at: Date; inStock: boolean };

/**
 * The purchases that say something about the day. A cancellation ends its own purchase only: an import
 * carries the old receipt date, so a later cancellation must not end the import that replaced it. A
 * cancelled import that was replaced never counts, also not for a day before its cancellation.
 */
function validPurchases<P extends AsOfPurchase>(
  purchases: P[],
  cutoff: Date,
): P[] {
  const reimported = purchases.some(
    (purchase) =>
      isOpening(purchase) &&
      purchase.status !== VehiclePurchaseStatus.CANCELLED &&
      purchase.received_at !== null &&
      purchase.received_at < cutoff,
  );
  return purchases.filter((purchase) => {
    if (purchase.status !== VehiclePurchaseStatus.CANCELLED) return true;
    if (reimported && isOpening(purchase)) return false;
    return (purchase.payable_cancelled_at ?? purchase.updatedAt) >= cutoff;
  });
}

function isOpening(purchase: AsOfPurchase): boolean {
  return purchase.acquisition_kind === VehicleAcquisitionKind.OPENING_BALANCE;
}

function purchaseEvents(purchase: AsOfPurchase): StockEvent[] {
  return purchase.received_at
    ? [{ at: purchase.received_at, inStock: true }]
    : [];
}

/** A sale takes the car out of stock; its take-back brings it in again. */
function saleEvents(row: AsOfLedgerRow): StockEvent[] {
  if (row.entry_type !== VehicleLedgerEntryType.SALE) return [];
  return [{ at: row.posting_date, inStock: row.reversal_of_id !== null }];
}

/** When the car came into the stock it was in at the cutoff; null if it was not in stock then. */
export function stockSince(
  purchases: AsOfPurchase[],
  ledger: AsOfLedgerRow[],
  cutoff: Date,
): Date | null {
  const events = [
    ...validPurchases(purchases, cutoff).flatMap(purchaseEvents),
    ...ledger.flatMap(saleEvents),
  ]
    .filter((event) => event.at < cutoff)
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const last = events.at(-1);
  return last?.inStock ? last.at : null;
}

/**
 * The price of an imported car that was added later belongs to its receipt: the car was not free on
 * the days before the price was typed in.
 */
function datedForReport(
  row: AsOfLedgerRow,
  openingReceipts: ReadonlyMap<string, Date>,
): AsOfLedgerRow {
  if (
    row.entry_type !== VehicleLedgerEntryType.PURCHASE ||
    row.reversal_of_id !== null ||
    !row.vehicle_purchase_id
  ) {
    return row;
  }
  const receivedAt = openingReceipts.get(row.vehicle_purchase_id);
  return receivedAt ? { ...row, posting_date: receivedAt } : row;
}

/** Rows of a cancelled purchase that does not count on the day are left out. */
function rowsOfValidPurchases(
  purchases: AsOfPurchase[],
  ledger: AsOfLedgerRow[],
  cutoff: Date,
): AsOfLedgerRow[] {
  const valid = new Set(validPurchases(purchases, cutoff));
  const dropped = new Set(
    purchases.filter((purchase) => !valid.has(purchase)).map(({ id }) => id),
  );
  return ledger.filter((row) => !dropped.has(row.vehicle_purchase_id ?? ''));
}

function createdTimes(rows: AsOfLedgerRow[]): number[] {
  return rows.map((row) => row.createdAt.getTime());
}

/**
 * When the first cycle after the cutoff was opened. Some later bookings carry the time of the original
 * receipt (trade-in excess, cancelled import): they belong to the cycle of the day and open none.
 */
function nextCycleStart(
  rows: AsOfLedgerRow[],
  booked: AsOfLedgerRow[],
  cutoff: Date,
): number {
  const current = Math.max(...createdTimes(booked.filter(opensStockCycle)));
  const later = rows.filter(
    (row) => row.posting_date >= cutoff && opensStockCycle(row),
  );
  return Math.min(...createdTimes(later).filter((time) => time > current));
}

/** Cost basis the car had at the cutoff: its stock cycle of that day, without later bookings. */
export function costBasisAt(
  purchases: AsOfPurchase[],
  ledger: AsOfLedgerRow[],
  cutoff: Date,
): Prisma.Decimal {
  const openingReceipts = new Map(
    purchases.flatMap((purchase): [string, Date][] =>
      isOpening(purchase) && purchase.received_at
        ? [[purchase.id, purchase.received_at]]
        : [],
    ),
  );
  const rows = rowsOfValidPurchases(purchases, ledger, cutoff).map((row) =>
    datedForReport(row, openingReceipts),
  );
  const booked = rows.filter((row) => row.posting_date < cutoff);
  const lastSale = Math.max(
    ...createdTimes(
      booked.filter(
        (row) =>
          row.entry_type === VehicleLedgerEntryType.SALE &&
          row.reversal_of_id === null,
      ),
    ),
  );
  const sinceSale = booked.filter((row) => row.createdAt.getTime() > lastSale);
  // Rows written since a later acquisition or take-back belong to that later cycle.
  const nextCycle = nextCycleStart(rows, sinceSale, cutoff);
  return costBasisOfCurrentCycle(
    sinceSale.filter((row) => row.createdAt.getTime() < nextCycle),
  );
}

/** AUT-3620: whether the car's receipt of that day is an opening balance that still has no price. */
export function costMissingAt(
  purchases: (AsOfPurchase & { purchase_price: Prisma.Decimal })[],
  cutoff: Date,
): boolean {
  const receipt = validPurchases(purchases, cutoff)
    .filter((p) => p.received_at !== null && p.received_at < cutoff)
    .sort((a, b) => a.received_at!.getTime() - b.received_at!.getTime())
    .at(-1);
  return receipt !== undefined && isUnpricedOpening(receipt);
}

export type StockSnapshot = {
  site_id: string | null;
  location_id: string | null;
  inventory_role: VehicleInventoryRole;
  stock_status: VehicleStockStatus | null;
};

/** The vehicle as it was in stock before a change; null if the change did not start from stock. */
function stockStateBefore(before: Prisma.JsonValue): StockSnapshot | null {
  if (!before || typeof before !== 'object' || Array.isArray(before)) {
    return null;
  }
  const state = before as Partial<StockSnapshot>;
  return state.stock_status ? (state as StockSnapshot) : null;
}

/**
 * Lot, site, role and status the car had at the cutoff. `changesSince` are the audited states before
 * its changes from the cutoff on, oldest first. The first one that starts in stock still holds them;
 * an intake (the change into stock) says nothing about a day the car already stood there.
 */
export function snapshotAt(
  current: StockSnapshot,
  changesSince: Prisma.JsonValue[],
): StockSnapshot {
  for (const before of changesSince) {
    const state = stockStateBefore(before);
    if (state) return state;
  }
  return current;
}
