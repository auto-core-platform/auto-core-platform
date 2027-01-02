import { ImportRowAction } from '@prisma/client';
import { CUSTOMER_EMAIL_IN_USE } from './customer-import.email-match.js';
import { IMPORT_ERROR_CODES, IMPORT_YEAR_UNKNOWN } from './import.constants.js';
import { extractCustomFieldMappings } from './import-custom-fields.util.js';
import type { ImportJobTotals } from './import.types.js';
import { SUPPLIER_ONLY_SCOPE } from './supplier-price-list-main-supplier.js';

type DryRunTotalsRow = {
  action: ImportRowAction;
  normalized?: Record<string, unknown> | null;
  warnings?: Array<{ code?: string }>;
};

function isPriceJumpFlagged(row: DryRunTotalsRow): boolean {
  return (
    row.normalized?.price_jump_flagged === true ||
    Boolean(
      row.warnings?.some(
        (warning) => warning.code === IMPORT_ERROR_CODES.PRICE_JUMP_EXCEEDED,
      ),
    )
  );
}

export function countPriceCheck(totals: ImportJobTotals, check: unknown): void {
  if (check === 'BELOW_COST') {
    totals.price_below_cost = (totals.price_below_cost ?? 0) + 1;
  } else if (check === 'NO_MARKUP') {
    totals.price_no_markup = (totals.price_no_markup ?? 0) + 1;
  }
}

export function countSharedEmail(
  totals: ImportJobTotals,
  row: DryRunTotalsRow,
): void {
  if (row.warnings?.some((w) => w.code === CUSTOMER_EMAIL_IN_USE)) {
    totals.shared_email = (totals.shared_email ?? 0) + 1;
  }
}

/** New vehicles the file gives no model year for. */
export function countUnknownYear(
  totals: ImportJobTotals,
  row: DryRunTotalsRow,
): void {
  if (
    row.action === ImportRowAction.CREATE &&
    row.warnings?.some((w) => w.code === IMPORT_YEAR_UNKNOWN)
  ) {
    totals.unknown_year = (totals.unknown_year ?? 0) + 1;
  }
}

export function countSupplierRow(
  totals: ImportJobTotals,
  row: DryRunTotalsRow,
): void {
  if (
    row.action === ImportRowAction.UPDATE &&
    row.normalized?.price_scope === SUPPLIER_ONLY_SCOPE
  ) {
    totals.supplier_offer_only = (totals.supplier_offer_only ?? 0) + 1;
  }
  if (row.normalized?.brand_unconfirmed === true) {
    totals.brand_unconfirmed = (totals.brand_unconfirmed ?? 0) + 1;
  }
}

/**
 * The dry run's loss, shared e-mail and unknown year row counts. Apply totals start over, but a retry needs the
 * same confirmation and the report keeps the count, so every rebuild of the totals carries them along.
 */
export function priceLossTotals(
  totals: ImportJobTotals | null | undefined,
): Pick<
  ImportJobTotals,
  'price_below_cost' | 'price_no_markup' | 'shared_email' | 'unknown_year'
> {
  return {
    ...(totals?.unknown_year ? { unknown_year: totals.unknown_year } : {}),
    ...(totals?.shared_email ? { shared_email: totals.shared_email } : {}),
    ...(totals?.price_below_cost
      ? { price_below_cost: totals.price_below_cost }
      : {}),
    ...(totals?.price_no_markup
      ? { price_no_markup: totals.price_no_markup }
      : {}),
  };
}

function countAction(totals: ImportJobTotals, action: ImportRowAction): void {
  if (action === ImportRowAction.CREATE) totals.create += 1;
  else if (action === ImportRowAction.UPDATE) totals.update += 1;
  else if (action === ImportRowAction.SKIP) totals.skip += 1;
  else if (action === ImportRowAction.ERROR) totals.error += 1;
}

export function initCustomFieldCounts(
  mapping?: Record<string, string>,
): Record<string, number> {
  const counts: Record<string, number> = {};
  if (!mapping) {
    return counts;
  }
  for (const { key } of extractCustomFieldMappings(mapping)) {
    counts[key] = 0;
  }
  return counts;
}

function accumulateRowCustomFieldCounts(
  row: DryRunTotalsRow,
  counts: Record<string, number>,
): void {
  if (
    row.action !== ImportRowAction.CREATE &&
    row.action !== ImportRowAction.UPDATE
  ) {
    return;
  }
  const cf = row.normalized?.custom_fields;
  if (!cf || typeof cf !== 'object' || Array.isArray(cf)) {
    return;
  }
  for (const [key, val] of Object.entries(cf as Record<string, unknown>)) {
    if (val !== null && val !== undefined && val !== '') {
      counts[key] = (counts[key] ?? 0) + 1;
    }
  }
}

export function accumulateRowsCustomFieldCounts(
  rows: DryRunTotalsRow[],
  counts: Record<string, number>,
): void {
  for (const row of rows) {
    accumulateRowCustomFieldCounts(row, counts);
  }
}

/** Totals of a dry run, including how many rows carry a price jump or mapped custom fields. */
export function computeDryRunTotals(
  rows: DryRunTotalsRow[],
  mapping?: Record<string, string>,
): ImportJobTotals {
  const customFieldCounts = initCustomFieldCounts(mapping);
  const totals: ImportJobTotals = {
    rows: 0,
    create: 0,
    update: 0,
    skip: 0,
    error: 0,
    flagged_jumps: 0,
  };
  for (const row of rows) {
    totals.rows += 1;
    countAction(totals, row.action);
    countPriceCheck(totals, row.normalized?.price_check);
    countSupplierRow(totals, row);
    countSharedEmail(totals, row);
    countUnknownYear(totals, row);
    if (isPriceJumpFlagged(row)) {
      totals.flagged_jumps = (totals.flagged_jumps ?? 0) + 1;
    }
    accumulateRowCustomFieldCounts(row, customFieldCounts);
  }
  if (Object.keys(customFieldCounts).length > 0) {
    totals.custom_field_counts = customFieldCounts;
  }
  return totals;
}

/** Zeroed totals for an apply run over `rowCount` rows. */
export function createApplyTotals(
  rowCount: number,
  customFieldCounts?: Record<string, number>,
): ImportJobTotals {
  return {
    rows: rowCount,
    create: 0,
    update: 0,
    skip: 0,
    error: 0,
    ...(customFieldCounts ? { custom_field_counts: customFieldCounts } : {}),
  };
}

/** Seeds apply totals for a resumed batch from stored job totals. */
export function createResumedApplyTotals(
  rowCount: number,
  storedTotals: ImportJobTotals | null | undefined,
): ImportJobTotals {
  const totals = createApplyTotals(
    Math.max(rowCount, storedTotals?.rows ?? 0),
    storedTotals?.custom_field_counts,
  );
  if (!storedTotals) {
    return totals;
  }
  totals.create = storedTotals.create ?? 0;
  totals.update = storedTotals.update ?? 0;
  totals.skip = storedTotals.skip ?? 0;
  totals.error = storedTotals.error ?? 0;
  return { ...totals, ...priceLossTotals(storedTotals) };
}

/** Counts a row that was written as CREATE or UPDATE. Other outcomes are not tallied here. */
export function tallyWrittenRow(
  totals: ImportJobTotals,
  action: ImportRowAction,
): void {
  if (action === ImportRowAction.CREATE) totals.create += 1;
  else if (action === ImportRowAction.UPDATE) totals.update += 1;
}

export type ImportApplyRowTally = 'skip' | 'error' | 'written' | 'noop';

/** Returns apply totals after one background row outcome (does not mutate `totals`). */
export function importTotalsAfterApplyRowTally(
  totals: ImportJobTotals,
  action: ImportRowAction,
  tally: ImportApplyRowTally,
): ImportJobTotals {
  const next = { ...totals };
  if (tally === 'skip') {
    next.skip += 1;
  } else if (tally === 'error') {
    next.error += 1;
  } else if (tally === 'written') {
    tallyWrittenRow(next, action);
  } else if (tally === 'noop') {
    tallyWrittenRow(next, action);
  }
  return next;
}
