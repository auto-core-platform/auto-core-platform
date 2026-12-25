import { Prisma } from '@prisma/client';
import {
  NOT_EXPORTED_KINDS,
  type NotExportedItem,
  type NotExportedKind,
} from './not-exported-kinds.js';

export type ManualBookingMark = {
  month: string;
  kind: NotExportedKind;
  markedByName: string | null;
  markedAt: string;
};

export type NotExportedRow = {
  month: string;
  kind: NotExportedKind;
  count: number;
  /** Signed sum of the items that have a value; `null` if none has one. */
  total: string | null;
  withoutCostCount: number;
  mark: Omit<ManualBookingMark, 'month' | 'kind'> | null;
};

export const monthOf = (day: string): string => day.slice(0, 7);

/** An exported record never counts as missing, whichever step exported it. */
export function withoutExported(
  items: readonly NotExportedItem[],
  exportedIds: ReadonlySet<string>,
): NotExportedItem[] {
  return items.filter((item) => !exportedIds.has(item.id));
}

function sumAmounts(items: readonly NotExportedItem[]): string | null {
  const valued = items.flatMap((item) => item.amount ?? []);
  if (valued.length === 0) return null;
  return valued
    .reduce((sum, amount) => sum.add(amount), new Prisma.Decimal(0))
    .toFixed(2);
}

/** One row per month and kind that has items, months ascending, kinds in the order of the ADR. */
export function buildNotExportedRows(
  items: readonly NotExportedItem[],
  marks: readonly ManualBookingMark[],
): NotExportedRow[] {
  const groups = new Map<string, NotExportedItem[]>();
  for (const item of items) {
    const key = `${monthOf(item.date)}|${item.kind}`;
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  const rows = [...groups.values()].map((group): NotExportedRow => {
    const month = monthOf(group[0].date);
    const { kind } = group[0];
    const mark = marks.find(
      (entry) => entry.month === month && entry.kind === kind,
    );
    return {
      month,
      kind,
      count: group.length,
      total: sumAmounts(group),
      withoutCostCount: group.filter((item) => item.amount === null).length,
      mark: mark
        ? { markedByName: mark.markedByName, markedAt: mark.markedAt }
        : null,
    };
  });
  const order = (row: NotExportedRow) =>
    `${row.month}|${String(NOT_EXPORTED_KINDS.indexOf(row.kind)).padStart(2, '0')}`;
  return rows.sort((a, b) => order(a).localeCompare(order(b)));
}
