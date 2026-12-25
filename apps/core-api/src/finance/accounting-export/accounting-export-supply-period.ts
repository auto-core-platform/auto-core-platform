import type { AccountingExportBookingRow } from './accounting-export.types.js';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The day the supply was completed, from the frozen snapshot; a range counts with its last day. */
function readSupplyDate(snapshot: unknown): string | null {
  if (!snapshot || typeof snapshot !== 'object') {
    return null;
  }
  const { supply_date_from: from, supply_date_to: to } = snapshot as {
    supply_date_from?: unknown;
    supply_date_to?: unknown;
  };
  const day = to ?? from;
  return typeof day === 'string' && ISO_DAY.test(day) ? day : null;
}

/**
 * AUT-4535: date of supply and tax period of an invoice or credit note. An invoice
 * is taxed in the period of supply. A credit note passes its own day: a later
 * reduction is taxed when it happens (§ 17 (1) UStG), not in the original month.
 */
export function withSupplyPeriod(
  rows: AccountingExportBookingRow[],
  snapshot: unknown,
  creditNoteDate?: string,
): AccountingExportBookingRow[] {
  const supplyDate = readSupplyDate(snapshot);
  if (!supplyDate) {
    return rows;
  }
  return rows.map((row) => ({
    ...row,
    supplyDate,
    taxPeriodDate: creditNoteDate ?? supplyDate,
  }));
}
