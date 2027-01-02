import { Prisma, type TransactionType } from '@prisma/client';
import {
  groupPartMovements,
  type PartHistoryRow,
  type PartLedgerRow,
} from '../../src/inventory/part-last-movement.js';
import {
  enumerateDates,
  localDateStartUtc,
} from '../../src/workshop/workshop-kpi-reports.math.js';
import { listSlowMovers } from '../../src/workshop/workshop-kpi-slow-movers.js';
import { addIsoDays } from '../../src/workshop/workshop-planner.time.js';

export type OracleLedgerRow = PartLedgerRow & {
  location_id: string;
  cost_basis: Prisma.Decimal | null;
};

/**
 * The parts turnover as it was calculated in JavaScript before the sums moved to PostgreSQL (ADR-0060): it walks
 * through every booking and every day. `ledger` must be sorted by createdAt and seq. Do not "improve" it: the
 * sums, the daily balances and the grouping of bookings are a second calculation. Day starts and the rule for slow
 * movers come from the production code, so the written cases in the spec must cover those.
 */
export function partsTurnoverOracle(input: {
  ledger: OracleLedgerRow[];
  catalog: { id: string; sku: string; name: string }[];
  historyRows: PartHistoryRow[];
  monthlyPartIds: string[];
  from: string;
  to: string;
  timeZone: string;
}) {
  const { ledger, from, to, timeZone } = input;
  const zero = new Prisma.Decimal(0);
  const rangeStart = localDateStartUtc(from, timeZone);
  const rangeEnd = localDateStartUtc(addIsoDays(to, 1), timeZone);
  const rows = ledger.filter((row) => row.createdAt < rangeEnd);

  const issued = (type: TransactionType) =>
    rows
      .filter((row) => row.type === type && row.createdAt >= rangeStart)
      .reduce(
        (sum, row) =>
          row.cost_basis
            ? sum.plus(row.quantity.negated().mul(row.cost_basis))
            : sum,
        zero,
      );
  const workshop = issued('WORKSHOP_CONSUMPTION');
  const counter = issued('SALE_ISSUE');
  const issuedCost = workshop.plus(counter);

  const bins = new Map<
    string,
    {
      itemId: string;
      quantity: Prisma.Decimal;
      value: Prisma.Decimal;
      unvalued: Prisma.Decimal;
    }
  >();
  let next = 0;
  let total = zero;
  let days = 0;
  let anyUnvalued = false;
  let unvaluedItems = new Set<string>();
  for (const date of enumerateDates(from, to)) {
    const dayEnd = localDateStartUtc(addIsoDays(date, 1), timeZone);
    for (; next < rows.length && rows[next].createdAt < dayEnd; next += 1) {
      const row = rows[next];
      const key = `${row.item_id}:${row.location_id}`;
      const bin = bins.get(key) ?? {
        itemId: row.item_id,
        quantity: zero,
        value: zero,
        unvalued: zero,
      };
      bin.quantity = bin.quantity.plus(row.quantity);
      if (row.cost_basis === null) {
        bin.unvalued = bin.unvalued.plus(row.quantity);
      } else {
        bin.value = bin.value.plus(row.quantity.mul(row.cost_basis));
      }
      bins.set(key, bin);
    }
    unvaluedItems = new Set();
    for (const bin of bins.values()) {
      if (bin.quantity.lte(0)) continue;
      if (bin.unvalued.gt(0)) unvaluedItems.add(bin.itemId);
      total = total.plus(bin.value);
    }
    days += 1;
    anyUnvalued ||= unvaluedItems.size > 0;
  }
  const average = anyUnvalued ? null : total.dividedBy(days);

  const stockByItem = new Map<
    string,
    { quantity: Prisma.Decimal; stockValue: Prisma.Decimal; unvalued: boolean }
  >();
  for (const bin of bins.values()) {
    if (bin.quantity.lte(0)) continue;
    const item = stockByItem.get(bin.itemId) ?? {
      quantity: zero,
      stockValue: zero,
      unvalued: false,
    };
    item.quantity = item.quantity.plus(bin.quantity);
    item.stockValue = item.stockValue.plus(bin.value);
    item.unvalued ||= bin.unvalued.gt(0);
    stockByItem.set(bin.itemId, item);
  }

  return {
    issued_cost: issuedCost.toFixed(2),
    workshop_issued_cost: workshop.toFixed(2),
    counter_issued_cost: counter.toFixed(2),
    average_stock_value: average?.toFixed(2) ?? null,
    turnover:
      average && !average.isZero()
        ? issuedCost.dividedBy(average).toFixed(2)
        : null,
    unvalued_stock_item_count: unvaluedItems.size,
    slow_movers: listSlowMovers({
      stockByItem,
      catalogById: new Map(input.catalog.map((item) => [item.id, item])),
      movementGroups: groupPartMovements(rows),
      historyRows: input.historyRows,
      monthlyPartIds: input.monthlyPartIds,
      to,
      timeZone,
    }),
  };
}
