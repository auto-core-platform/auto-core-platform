import { Prisma } from '@prisma/client';
import {
  applyValuationStep,
  computeExtendedValue,
  isTransferTransactionType,
  type ValuationState,
} from './inventory-valuation.math.js';
import {
  toValuationBooking,
  type ReplayLedgerRow,
  type RevaluationReplay,
} from './inventory-valuation-replay.js';

import Decimal = Prisma.Decimal;

const ZERO = new Decimal(0);

/**
 * Moving-average pool per item after replaying the rows (which must be in `seq` order). Pass the pools of
 * the earlier rows to continue a replay; they are updated in place.
 */
export function replayPools(
  rows: ReadonlyArray<ReplayLedgerRow & { item_id: string; seq?: bigint }>,
  pools: Map<string, ValuationState> = new Map(),
  revaluations?: RevaluationReplay,
): Map<string, ValuationState> {
  for (const row of rows) {
    if (isTransferTransactionType(row.type)) continue;
    const current = pools.get(row.item_id) ?? {
      averageUnitCost: null,
      valuedQuantity: ZERO,
    };
    const before =
      revaluations?.applyBefore(row.item_id, row.seq ?? null, current) ??
      current;
    pools.set(
      row.item_id,
      applyValuationStep(before, toValuationBooking(row)).state,
    );
  }
  return pools;
}

/** Replays a ledger of any length, holding one batch of rows and the pool of each item at a time. */
export async function replayPoolsInBatches<
  Row extends ReplayLedgerRow & { item_id: string; seq: bigint },
>(
  loadAfter: (seq: bigint | null) => Promise<Row[]>,
  batchSize: number,
  revaluations?: RevaluationReplay,
): Promise<Map<string, ValuationState>> {
  let pools = new Map<string, ValuationState>();
  let last: bigint | null = null;
  for (;;) {
    const rows: Row[] = await loadAfter(last);
    pools = replayPools(rows, pools, revaluations);
    if (rows.length < batchSize) break;
    last = rows[rows.length - 1].seq;
  }
  // Booked after the last journal row of the item.
  for (const [itemId, state] of pools) {
    if (revaluations) {
      pools.set(itemId, revaluations.applyBefore(itemId, null, state));
    }
  }
  return pools;
}

export interface ValueLine {
  itemId: string;
  quantity: Prisma.Decimal;
  averageUnitCost: Prisma.Decimal | null;
  /** Null when the item has no average price yet and no difference was booked on a past day. */
  value: Prisma.Decimal | null;
  /** Ledger stock of the same scope; differs from `quantity` when units never got a price. */
  stockQuantity: Prisma.Decimal;
}

/**
 * One line per item with a quantity or stock. For the whole legal entity the quantity is the valued pool
 * (so today's sum is `valued_quantity × average_unit_cost`); for one site it is that site's ledger stock at
 * the legal entity's average, because the pool is not split by site.
 */
export function buildValueLines(
  pools: ReadonlyMap<string, ValuationState>,
  stock: ReadonlyMap<string, Prisma.Decimal>,
  bySite: boolean,
): ValueLine[] {
  const itemIds = new Set([...stock.keys(), ...(bySite ? [] : pools.keys())]);
  const lines: ValueLine[] = [];
  for (const itemId of itemIds) {
    const pool = pools.get(itemId);
    const averageUnitCost = pool?.averageUnitCost ?? null;
    const stockQuantity = stock.get(itemId) ?? ZERO;
    const valued = pool?.valuedQuantity ?? ZERO;
    const quantity =
      bySite || averageUnitCost === null ? stockQuantity : valued;
    if (quantity.isZero() && stockQuantity.isZero()) continue;
    lines.push({
      itemId,
      quantity,
      averageUnitCost,
      value:
        averageUnitCost === null
          ? null
          : computeExtendedValue(quantity, averageUnitCost),
      stockQuantity,
    });
  }
  return lines;
}

function averageAfter(
  line: ValueLine | undefined,
  row: LateDifferenceRow,
  quantity: Prisma.Decimal,
  value: Prisma.Decimal,
): Prisma.Decimal | null {
  if (line?.averageUnitCost === null) return null;
  return quantity.isZero()
    ? (line?.averageUnitCost ?? row.cost_basis)
    : value.div(quantity).toDecimalPlaces(4);
}

/**
 * AUT-4893: adds the differences booked on a past day to its lines. They enter with their booked value, as in the
 * accounting export, not with the average of that day; the average of the line follows. Stock that never got a price
 * keeps its quantity and stays without an average, so the report still counts it as unvalued.
 */
export function addBackdatedRows(
  lines: readonly ValueLine[],
  rows: readonly (LateDifferenceRow & { item_id: string })[],
): ValueLine[] {
  const byItem = new Map(lines.map((line) => [line.itemId, line]));
  for (const row of rows) {
    const line = byItem.get(row.item_id);
    const quantity = (line?.quantity ?? ZERO).add(row.quantity);
    const value = (line?.value ?? ZERO).add(
      computeExtendedValue(row.quantity, row.cost_basis ?? ZERO),
    );
    byItem.set(row.item_id, {
      itemId: row.item_id,
      quantity,
      value,
      averageUnitCost: averageAfter(line, row, quantity, value),
      stockQuantity: (line?.stockQuantity ?? ZERO).add(row.quantity),
    });
  }
  return [...byItem.values()].filter(
    ({ quantity, stockQuantity, value }) =>
      !quantity.isZero() || !stockQuantity.isZero() || !value?.isZero(),
  );
}

export function sumValues(
  values: ReadonlyArray<Prisma.Decimal | null>,
): Prisma.Decimal {
  return values.reduce<Prisma.Decimal>(
    (sum, value) => (value ? sum.add(value) : sum),
    ZERO,
  );
}

export interface LateDifferenceRow {
  quantity: Prisma.Decimal;
  cost_basis: Prisma.Decimal | null;
}

/** The one line "count differences, booked later": signed quantity and value of the late rows. */
export function sumLateDifferences(rows: readonly LateDifferenceRow[]) {
  if (rows.length === 0) return null;
  return {
    quantity: rows.reduce<Prisma.Decimal>(
      (sum, row) => sum.add(row.quantity),
      ZERO,
    ),
    value: sumValues(
      rows.map((row) =>
        row.cost_basis
          ? computeExtendedValue(row.quantity, row.cost_basis)
          : null,
      ),
    ),
    unvaluedCount: rows.filter((row) => !row.cost_basis).length,
  };
}
