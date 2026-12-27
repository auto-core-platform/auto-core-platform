import {
  Prisma,
  VehicleAcquisitionKind,
  VehicleLedgerEntryType,
  VehiclePurchaseStatus,
  type VehicleInventoryRole,
  type VehicleStockStatus,
} from '@prisma/client';
import { costBasisOfCurrentCycle, opensStockCycle } from './vehicle-cost.js';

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

function purchaseEvents(purchase: AsOfPurchase): StockEvent[] {
  if (!purchase.received_at) return [];
  const received = { at: purchase.received_at, inStock: true };
  if (purchase.status !== VehiclePurchaseStatus.CANCELLED) return [received];
  const cancelledAt = purchase.payable_cancelled_at ?? purchase.updatedAt;
  return [received, { at: cancelledAt, inStock: false }];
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
    ...purchases.flatMap(purchaseEvents),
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

function earliest(rows: AsOfLedgerRow[]): number {
  return Math.min(...rows.map((row) => row.createdAt.getTime()));
}

/** Cost basis the car had at the cutoff: its stock cycle of that day, without later bookings. */
export function costBasisAt(
  purchases: AsOfPurchase[],
  ledger: AsOfLedgerRow[],
  cutoff: Date,
): Prisma.Decimal {
  const openingReceipts = new Map(
    purchases.flatMap((purchase): [string, Date][] =>
      purchase.acquisition_kind === VehicleAcquisitionKind.OPENING_BALANCE &&
      purchase.received_at
        ? [[purchase.id, purchase.received_at]]
        : [],
    ),
  );
  const rows = ledger.map((row) => datedForReport(row, openingReceipts));
  const booked = rows.filter((row) => row.posting_date < cutoff);
  // Rows written since a later acquisition or take-back belong to that later cycle.
  const nextCycle = earliest(
    rows.filter((row) => row.posting_date >= cutoff && opensStockCycle(row)),
  );
  const soldBefore = booked.filter(
    (row) =>
      row.entry_type === VehicleLedgerEntryType.SALE &&
      row.reversal_of_id === null,
  );
  const lastSale = Math.max(
    ...soldBefore.map((row) => row.createdAt.getTime()),
  );
  return costBasisOfCurrentCycle(
    booked.filter(
      (row) =>
        row.createdAt.getTime() < nextCycle &&
        row.createdAt.getTime() > lastSale,
    ),
  );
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
