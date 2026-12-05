import { ImportRowAction } from '@prisma/client';
import type { DryRunRowResult, ImportJobTotals } from './import.types.js';
import {
  formatMoneyFromCents,
  tryParseMoneyToCents,
} from './migration-money.util.js';

function rowValueCents(row: DryRunRowResult): bigint {
  if (row.action === ImportRowAction.ERROR) {
    return 0n;
  }
  const lineValue = row.normalized?.line_value;
  return typeof lineValue === 'string'
    ? (tryParseMoneyToCents(lineValue) ?? 0n)
    : 0n;
}

/**
 * Adds the planned rows' stock value to the totals. The value accumulates when the rows
 * arrive in pages; the control sum is the manifest stock_value, when one was declared.
 */
export function addStockValueTotals(
  totals: ImportJobTotals,
  rows: DryRunRowResult[],
  control: string | null,
): ImportJobTotals {
  const previous = tryParseMoneyToCents(totals.stock_value?.total ?? '0.00');
  const total = rows.reduce(
    (sum, row) => sum + rowValueCents(row),
    previous ?? 0n,
  );
  const controlCents = control === null ? null : tryParseMoneyToCents(control);
  return {
    ...totals,
    stock_value: {
      total: formatMoneyFromCents(total),
      control:
        controlCents === null ? null : formatMoneyFromCents(controlCents),
      difference:
        controlCents === null
          ? null
          : formatMoneyFromCents(total - controlCents),
    },
  };
}
