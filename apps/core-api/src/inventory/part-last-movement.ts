import { type Prisma, TransactionType } from '@prisma/client';
import { siteDay } from '../common/i18n/vienna-date-time.js';

export type PartLedgerRow = {
  item_id: string;
  quantity: Prisma.Decimal;
  type: TransactionType;
  reference_id: string | null;
  movement_group_id: string | null;
  reversal_of_transaction_id: string | null;
  createdAt: Date;
};

export type PartHistoryRow = {
  catalog_item_id: string;
  last_issue_date: Date | null;
  last_receipt_date: Date | null;
  first_receipt_date: Date | null;
};

/** Days as YYYY-MM-DD in the time zone of the site. */
export type PartMovementDates = {
  /** The later one of ACP and taken over. */
  lastIssue: string | null;
  /** The later one of ACP and taken over. */
  lastReceipt: string | null;
  /** The earlier one of ACP and taken over. */
  firstReceipt: string | null;
  /** Opening stock booked or history taken over: the part is older than ACP. */
  beforeAcp: boolean;
};

type LedgerDates = {
  lastIssue: Date | null;
  lastReceipt: Date | null;
  firstReceipt: Date | null;
  hasOpeningStock: boolean;
};

function transferKeys(row: PartLedgerRow): string[] {
  return [row.reference_id, row.movement_group_id]
    .filter((id): id is string => typeof id === 'string')
    .map((id) => `${row.item_id}:${id}`);
}

/** TRANSFER_OUT bookings of this site: their TRANSFER_IN twin is an internal move. */
function collectInternalTransferKeys(rows: PartLedgerRow[]): Set<string> {
  const keys = new Set<string>();
  for (const row of rows) {
    if (row.type === TransactionType.TRANSFER_OUT) {
      for (const key of transferKeys(row)) keys.add(key);
    }
  }
  return keys;
}

/**
 * Real stock receipts only: purchase receipts and transfers from another site.
 * Opening stock, bin moves, picks/releases, adjustments and reversals do not
 * make stock "new".
 */
function isRealReceipt(
  row: PartLedgerRow,
  internalTransferKeys: Set<string>,
): boolean {
  if (!row.quantity.gt(0) || row.reversal_of_transaction_id) return false;
  if (row.type === TransactionType.PURCHASE_RECEIPT) return true;
  return (
    row.type === TransactionType.TRANSFER_IN &&
    !transferKeys(row).some((key) => internalTransferKeys.has(key))
  );
}

/** Workshop use and counter sales. An undone issue keeps its date. */
function isIssue(row: PartLedgerRow): boolean {
  return (
    row.quantity.lt(0) &&
    (row.type === TransactionType.SALE_ISSUE ||
      row.type === TransactionType.WORKSHOP_CONSUMPTION)
  );
}

function later<T extends Date | string>(a: T | null, b: T | null): T | null {
  if (a === null || b === null) return a ?? b;
  return a >= b ? a : b;
}

function earlier<T extends Date | string>(a: T | null, b: T | null): T | null {
  if (a === null || b === null) return a ?? b;
  return a <= b ? a : b;
}

function collectLedgerDates(rows: PartLedgerRow[]): Map<string, LedgerDates> {
  const internalTransferKeys = collectInternalTransferKeys(rows);
  const byItem = new Map<string, LedgerDates>();
  for (const row of rows) {
    const dates: LedgerDates = byItem.get(row.item_id) ?? {
      lastIssue: null,
      lastReceipt: null,
      firstReceipt: null,
      hasOpeningStock: false,
    };
    byItem.set(row.item_id, dates);
    if (row.type === TransactionType.INITIAL_BALANCE) {
      dates.hasOpeningStock = true;
    } else if (isIssue(row)) {
      dates.lastIssue = later(dates.lastIssue, row.createdAt);
    } else if (isRealReceipt(row, internalTransferKeys)) {
      dates.lastReceipt = later(dates.lastReceipt, row.createdAt);
      dates.firstReceipt = earlier(dates.firstReceipt, row.createdAt);
    }
  }
  return byItem;
}

/** A `@db.Date` value is the UTC midnight of its day. */
function storedDay(date: Date | null | undefined): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

/**
 * The single rule for "last movement of a part at a site" (AUT-4904). Both
 * lists must belong to one site. Parts without any row are not in the result.
 */
export function summarizePartMovements(
  ledgerRows: PartLedgerRow[],
  historyRows: PartHistoryRow[],
  timeZone: string,
): Map<string, PartMovementDates> {
  const ledgerByItem = collectLedgerDates(ledgerRows);
  const historyByItem = new Map(
    historyRows.map((row) => [row.catalog_item_id, row]),
  );
  // Only the final instants are converted: siteDay creates a formatter per call.
  const ledgerDay = (instant: Date | null | undefined) =>
    instant ? siteDay(instant, timeZone) : null;

  const result = new Map<string, PartMovementDates>();
  for (const itemId of new Set([
    ...ledgerByItem.keys(),
    ...historyByItem.keys(),
  ])) {
    const ledger = ledgerByItem.get(itemId);
    const history = historyByItem.get(itemId);
    result.set(itemId, {
      lastIssue: later(
        ledgerDay(ledger?.lastIssue),
        storedDay(history?.last_issue_date),
      ),
      lastReceipt: later(
        ledgerDay(ledger?.lastReceipt),
        storedDay(history?.last_receipt_date),
      ),
      firstReceipt: earlier(
        ledgerDay(ledger?.firstReceipt),
        storedDay(history?.first_receipt_date),
      ),
      beforeAcp: history !== undefined || ledger?.hasOpeningStock === true,
    });
  }
  return result;
}
