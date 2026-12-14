import { Prisma } from '@prisma/client';

import Decimal = Prisma.Decimal;
import type { CountPostingRow } from './inventory-count-posting.plan.js';

export const TOP_DEVIATION_LIMIT = 5;

export interface PostingValuedRow {
  lineId: string;
  difference: Decimal;
  value: Decimal;
}

export interface PostingValueSummary {
  totalValue: Decimal;
  surplusCount: number;
  surplusValue: Decimal;
  shortageCount: number;
  shortageValue: Decimal;
  topDeviations: PostingValuedRow[];
}

/**
 * Splits the posting plan into surplus (positive difference) and shortage (negative) with their values, so the
 * dialog does not show only the netted balance, and ranks the largest deviations by absolute value.
 */
export function summarizePostingValues(
  rows: readonly CountPostingRow[],
  unitCostOf: (itemId: string) => Decimal | undefined,
): PostingValueSummary {
  const valued = rows.map((row) => ({
    lineId: row.lineId,
    difference: row.difference,
    value: row.difference.mul(unitCostOf(row.itemId) ?? 0),
  }));
  const surplus = valued.filter((row) => row.difference.gt(0));
  const shortage = valued.filter((row) => row.difference.lt(0));
  const sum = (list: readonly PostingValuedRow[]) =>
    list.reduce((acc, row) => acc.add(row.value), new Decimal(0));
  return {
    totalValue: sum(valued),
    surplusCount: surplus.length,
    surplusValue: sum(surplus),
    shortageCount: shortage.length,
    shortageValue: sum(shortage),
    topDeviations: [...valued]
      .sort((a, b) => b.value.abs().cmp(a.value.abs()))
      .slice(0, TOP_DEVIATION_LIMIT),
  };
}
