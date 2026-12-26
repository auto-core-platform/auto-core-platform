import { Prisma } from '@prisma/client';
import {
  GROSS_PROFIT_ROWS,
  type GrossProfitEntry,
  type GrossProfitRowKey,
} from './gross-profit.types.js';

const ZERO = new Prisma.Decimal(0);

export type GrossProfitSums = {
  revenue: Prisma.Decimal;
  knownRevenue: Prisma.Decimal;
  /** Revenue the percentage is measured on. */
  percentBase: Prisma.Decimal;
  cost: Prisma.Decimal;
  grossProfit: Prisma.Decimal;
  hours: Prisma.Decimal;
};

/** Cost and gross profit of the margin report, which the cars row must equal. */
export type CarTotals = { cost: Prisma.Decimal; grossMargin: Prisma.Decimal };

function emptySums(): GrossProfitSums {
  return {
    revenue: ZERO,
    knownRevenue: ZERO,
    percentBase: ZERO,
    cost: ZERO,
    grossProfit: ZERO,
    hours: ZERO,
  };
}

function addSums(a: GrossProfitSums, b: GrossProfitSums): GrossProfitSums {
  return {
    revenue: a.revenue.add(b.revenue),
    knownRevenue: a.knownRevenue.add(b.knownRevenue),
    percentBase: a.percentBase.add(b.percentBase),
    cost: a.cost.add(b.cost),
    grossProfit: a.grossProfit.add(b.grossProfit),
    hours: a.hours.add(b.hours),
  };
}

function entrySums(entry: GrossProfitEntry): GrossProfitSums {
  return {
    revenue: entry.revenue,
    knownRevenue: entry.knownRevenue,
    percentBase: entry.knownRevenue,
    cost: entry.cost,
    grossProfit: entry.knownRevenue.sub(entry.cost),
    hours: entry.hours,
  };
}

export function sumRows(
  entries: readonly GrossProfitEntry[],
  cars: CarTotals,
): Map<GrossProfitRowKey, GrossProfitSums> {
  const rows = new Map(
    GROSS_PROFIT_ROWS.map((row) => [
      row,
      entries
        .filter((entry) => entry.row === row)
        .reduce((sum, entry) => addSums(sum, entrySums(entry)), emptySums()),
    ]),
  );
  const car = rows.get('cars') as GrossProfitSums;
  rows.set('cars', {
    ...car,
    cost: cars.cost,
    grossProfit: cars.grossMargin,
    percentBase: cars.cost.add(cars.grossMargin),
  });
  return rows;
}

export function totalOfRows(
  rows: ReadonlyMap<GrossProfitRowKey, GrossProfitSums>,
): GrossProfitSums {
  return [...rows.values()].reduce(addSums, emptySums());
}

export type GrossProfitFigures = {
  revenue: string;
  cost: string | null;
  gross_profit: string;
  percent: string | null;
  revenue_without_cost: string;
  sold_hours: string | null;
};

/** Percent of the revenue with a known cost; labour has no cost, so no percentage. */
export function toFigures(
  sums: GrossProfitSums,
  row: GrossProfitRowKey | 'total',
): GrossProfitFigures {
  const labour = row === 'labour';
  return {
    revenue: sums.revenue.toFixed(2),
    cost: labour ? null : sums.cost.toFixed(2),
    gross_profit: sums.grossProfit.toFixed(2),
    percent:
      labour || sums.percentBase.lte(0)
        ? null
        : sums.grossProfit.div(sums.percentBase).mul(100).toFixed(1),
    revenue_without_cost: sums.revenue.sub(sums.knownRevenue).toFixed(2),
    sold_hours: labour ? sums.hours.toFixed(2) : null,
  };
}
