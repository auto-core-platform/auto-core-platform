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

/**
 * Ledger rows of one part that the rule below treats alike, with their first and last booking. The KPI report
 * groups a whole site in SQL (`partMovementGroups`), `groupPartMovements` does the same for loaded rows. Both must
 * find the same twins: a TRANSFER_IN with a TRANSFER_OUT of the site is an internal move.
 */
export type PartMovementGroup = {
  item_id: string;
  type: TransactionType;
  incoming: boolean;
  outgoing: boolean;
  reversal: boolean;
  /** The site also has a TRANSFER_OUT of the item with the same reference or movement group. */
  has_transfer_out: boolean;
  first_at: Date;
  last_at: Date;
};

function transferKeys(row: PartLedgerRow): string[] {
  return [row.reference_id, row.movement_group_id]
    .filter((id): id is string => typeof id === 'string')
    .map((id) => `${row.item_id}:${id}`);
}

export function groupPartMovements(rows: PartLedgerRow[]): PartMovementGroup[] {
  const transferOutKeys = new Set(
    rows
      .filter((row) => row.type === TransactionType.TRANSFER_OUT)
      .flatMap(transferKeys),
  );
  return rows.map((row) => ({
    item_id: row.item_id,
    type: row.type,
    incoming: row.quantity.gt(0),
    outgoing: row.quantity.lt(0),
    reversal: Boolean(row.reversal_of_transaction_id),
    has_transfer_out: transferKeys(row).some((key) => transferOutKeys.has(key)),
    first_at: row.createdAt,
    last_at: row.createdAt,
  }));
}

/**
 * Real stock receipts only: purchase receipts and transfers from another site.
 * Opening stock, bin moves, picks/releases, adjustments and reversals do not
 * make stock "new".
 */
function isRealReceipt(group: PartMovementGroup): boolean {
  if (!group.incoming || group.reversal) return false;
  if (group.type === TransactionType.PURCHASE_RECEIPT) return true;
  return group.type === TransactionType.TRANSFER_IN && !group.has_transfer_out;
}

/** Workshop use and counter sales. An undone issue keeps its date. */
function isIssue(group: PartMovementGroup): boolean {
  return (
    group.outgoing &&
    (group.type === TransactionType.SALE_ISSUE ||
      group.type === TransactionType.WORKSHOP_CONSUMPTION)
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

function collectLedgerDates(
  groups: PartMovementGroup[],
): Map<string, LedgerDates> {
  const byItem = new Map<string, LedgerDates>();
  for (const group of groups) {
    const dates: LedgerDates = byItem.get(group.item_id) ?? {
      lastIssue: null,
      lastReceipt: null,
      firstReceipt: null,
      hasOpeningStock: false,
    };
    byItem.set(group.item_id, dates);
    if (group.type === TransactionType.INITIAL_BALANCE) {
      dates.hasOpeningStock = true;
    } else if (isIssue(group)) {
      dates.lastIssue = later(dates.lastIssue, group.last_at);
    } else if (isRealReceipt(group)) {
      dates.lastReceipt = later(dates.lastReceipt, group.last_at);
      dates.firstReceipt = earlier(dates.firstReceipt, group.first_at);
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
  ledgerGroups: PartMovementGroup[],
  historyRows: PartHistoryRow[],
  timeZone: string,
): Map<string, PartMovementDates> {
  const ledgerByItem = collectLedgerDates(ledgerGroups);
  const historyByItem = new Map(
    historyRows.map((row) => [row.catalog_item_id, row]),
  );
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
