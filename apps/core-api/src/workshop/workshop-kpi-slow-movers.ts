import type { Prisma } from '@prisma/client';
import {
  type PartHistoryRow,
  type PartMovementDates,
  type PartMovementGroup,
  summarizePartMovements,
} from '../inventory/part-last-movement.js';
import type { WorkshopKpiSlowMoverDto } from './dto/workshop-kpi-reports.dto.js';
import { toIsoDate } from './workshop-kpi-reports.math.js';
import { dateOnly } from './workshop-kpi-schedule.js';

const DEFAULT_SLOW_MOVER_DAYS = 90;
/** Per group: parts with a known issue or none at all, and parts whose last issue is unknown. */
const SLOW_MOVER_LIMIT = 10;
const DAY_MS = 86_400_000;

type ItemStock = {
  quantity: Prisma.Decimal;
  stockValue: Prisma.Decimal;
  unvalued: boolean;
};

type SlowMoverInput = {
  /** Parts with stock at the end of the report range. */
  stockByItem: Map<string, ItemStock>;
  catalogById: Map<string, { sku: string; name: string }>;
  movementGroups: PartMovementGroup[];
  historyRows: PartHistoryRow[];
  /** Parts with quantities per month from before ACP. */
  monthlyPartIds: string[];
  to: string;
  timeZone: string;
};

/** Only stock that has been on hand longer than the threshold counts. */
function isSlowMover(movement: PartMovementDates, cutoffDay: string): boolean {
  const { lastIssue, lastReceipt, beforeAcp } = movement;
  if (!lastReceipt && !beforeAcp) return false;
  if (lastReceipt && lastReceipt >= cutoffDay) return false;
  return !lastIssue || lastIssue < cutoffDay;
}

/** Highest stock value first, parts without a value last. */
function compareStockValue(left: ItemStock, right: ItemStock): number {
  if (left.unvalued || right.unvalued) {
    return Number(left.unvalued) - Number(right.unvalued);
  }
  return right.stockValue.comparedTo(left.stockValue);
}

/** Months alone also prove that a part is older than ACP: it gets a row without dates. */
function withMonthlyParts(
  historyRows: PartHistoryRow[],
  monthlyPartIds: string[],
): PartHistoryRow[] {
  const datedIds = new Set(historyRows.map((row) => row.catalog_item_id));
  return [
    ...historyRows,
    ...monthlyPartIds
      .filter((id) => !datedIds.has(id))
      .map((id) => ({
        catalog_item_id: id,
        last_issue_date: null,
        last_receipt_date: null,
        first_receipt_date: null,
      })),
  ];
}

/** Parts on stock without an issue or receipt in the last 90 days, before ACP included (AUT-4904). */
export function listSlowMovers(
  input: SlowMoverInput,
): WorkshopKpiSlowMoverDto[] {
  const { stockByItem, catalogById, to } = input;
  const movements = summarizePartMovements(
    input.movementGroups,
    withMonthlyParts(input.historyRows, input.monthlyPartIds),
    input.timeZone,
  );
  const end = dateOnly(to).getTime();
  const cutoffDay = toIsoDate(new Date(end - DEFAULT_SLOW_MOVER_DAYS * DAY_MS));

  const known: WorkshopKpiSlowMoverDto[] = [];
  const unknown: WorkshopKpiSlowMoverDto[] = [];
  const byValue = [...stockByItem.entries()].sort(([, left], [, right]) =>
    compareStockValue(left, right),
  );
  for (const [itemId, stock] of byValue) {
    const catalogItem = catalogById.get(itemId);
    const movement = movements.get(itemId);
    if (!catalogItem || !movement || !isSlowMover(movement, cutoffDay)) {
      continue;
    }
    const { lastIssue, lastReceipt, beforeAcp } = movement;
    const issueUnknown = !lastIssue && beforeAcp;
    (issueUnknown ? unknown : known).push({
      catalog_item_id: itemId,
      sku: catalogItem.sku,
      name: catalogItem.name,
      quantity_on_hand: stock.quantity.toFixed(3),
      stock_value: stock.unvalued ? null : stock.stockValue.toFixed(2),
      days_since_last_issue: lastIssue
        ? (end - dateOnly(lastIssue).getTime()) / DAY_MS
        : null,
      last_issue_unknown: issueUnknown,
      last_receipt_date: lastReceipt,
    });
  }
  // Two limits: many unknown parts must not hide the known ones after a move to ACP.
  return [
    ...known.slice(0, SLOW_MOVER_LIMIT),
    ...unknown.slice(0, SLOW_MOVER_LIMIT),
  ];
}
