import { pickingListNumber } from './picking-number.js';
import type { PickingDates } from './picking-window.js';
import type { PickingLineView, PickingListView } from './picking-view.js';

/** A pickable assignment with its day and tyre warehouse resolved. */
export type PickingRow = PickingLineView & {
  date: string;
  warehouseCode: string;
  warehouseName: string;
};

const compareLines = (a: PickingLineView, b: PickingLineView): number =>
  a.rackCode.localeCompare(b.rackCode) ||
  (a.binLabel ?? '').localeCompare(b.binLabel ?? '') ||
  a.startsAt.localeCompare(b.startsAt) ||
  a.id.localeCompare(b.id);

/**
 * Groups rows into one list per day and tyre warehouse. Rows of other days are dropped; today comes before the
 * next working day, warehouses by code, lines by rack, bin, time and id.
 */
export function groupPickingLists(
  rows: readonly PickingRow[],
  dates: PickingDates,
): PickingListView[] {
  const kindOf = (date: string): PickingListView['kind'] | null =>
    date === dates.today ? 'today' : date === dates.next ? 'next' : null;
  const lists = new Map<string, { code: string; view: PickingListView }>();
  for (const { date, warehouseCode, warehouseName, ...line } of rows) {
    const kind = kindOf(date);
    if (!kind) {
      continue;
    }
    const number = pickingListNumber(date, warehouseCode);
    const entry = lists.get(number) ?? {
      code: warehouseCode,
      view: { number, date, kind, warehouseName, lines: [], picked: 0 },
    };
    entry.view.lines.push(line);
    lists.set(number, entry);
  }
  return [...lists.values()]
    .sort(
      (a, b) =>
        a.view.date.localeCompare(b.view.date) || a.code.localeCompare(b.code),
    )
    .map(({ view }) => ({
      ...view,
      lines: [...view.lines].sort(compareLines),
      picked: view.lines.filter((line) => line.pickedAt !== null).length,
    }));
}

/** Lists with at least one line still to pick: what the home screen offers. */
export const openPickingLists = (
  lists: readonly PickingListView[],
): PickingListView[] => lists.filter((list) => list.picked < list.lines.length);
