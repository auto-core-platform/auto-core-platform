import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  findPickLineCoverage,
  type PickLineCoverage,
} from './workshop-pick-auto-reserve.helpers.js';

export interface MissingPartsOrder {
  id: string;
  tasks: ReadonlyArray<{
    status: string;
    line_items: ReadonlyArray<{
      id: string;
      type: string;
      part_execution_status: string | null;
      quantity?: Prisma.Decimal;
    }>;
  }>;
}

function openPartLines(order: MissingPartsOrder) {
  return (order.tasks ?? [])
    .filter((task) => task.status !== 'DONE')
    .flatMap((task) => task.line_items)
    .filter(
      (line) =>
        line.type === 'PART' &&
        (line.part_execution_status === 'REQUESTED' ||
          line.part_execution_status === 'PENDING_PICK'),
    );
}

/**
 * AUT-4742: the one rule for "waiting for parts". An open part line is missing when it is only requested, or when the
 * free stock of the site cannot cover it (`findPickLineCoverage`, counting as the pick queue does) or it is bound to a
 * requisition or purchase order. Every other open line only needs to be picked.
 */
export async function findMissingPartLineIds(
  db: Prisma.TransactionClient | PrismaService,
  tenantId: string,
  siteId: string,
  orders: ReadonlyArray<MissingPartsOrder>,
): Promise<Set<string>> {
  const missing = new Set<string>();
  const toCheck: Array<{ orderId: string; lineId: string }> = [];
  for (const order of orders) {
    for (const line of openPartLines(order)) {
      if (line.part_execution_status === 'REQUESTED') missing.add(line.id);
      else toCheck.push({ orderId: order.id, lineId: line.id });
    }
  }
  if (toCheck.length === 0) return missing;
  const coverage = await findPickLineCoverage(db, tenantId, siteId, [
    ...new Set(toCheck.map((entry) => entry.orderId)),
  ]);
  for (const { lineId } of toCheck) {
    const line = coverage.get(lineId);
    if (line && uncoveredQuantity(line).gt(0)) missing.add(lineId);
  }
  return missing;
}

function uncoveredQuantity(line: PickLineCoverage): Prisma.Decimal {
  return line.shortage.add(line.ordered);
}

export type OpenPartStock = {
  lineId: string;
  state: 'RESERVED' | 'PARTIAL' | 'MISSING';
  missingQty: number;
};

function coveredLineStock(
  lineId: string,
  line: PickLineCoverage,
): OpenPartStock[] {
  const missing = uncoveredQuantity(line);
  if (missing.gt(0)) {
    const state = missing.gte(line.remaining) ? 'MISSING' : 'PARTIAL';
    return [{ lineId, state, missingQty: missing.toNumber() }];
  }
  const reserved = line.remaining.gt(0) && line.covered.gte(line.remaining);
  return reserved ? [{ lineId, state: 'RESERVED', missingQty: 0 }] : [];
}

/**
 * AUT-4057: where each open part line of one order stands, counted by the same rule as
 * `findMissingPartLineIds`. A line that free stock covers without a reservation is left out.
 */
export async function findOpenPartStock(
  db: Prisma.TransactionClient | PrismaService,
  tenantId: string,
  siteId: string,
  order: MissingPartsOrder,
): Promise<OpenPartStock[]> {
  const open = openPartLines(order);
  const coverage = open.some(
    (line) => line.part_execution_status === 'PENDING_PICK',
  )
    ? await findPickLineCoverage(db, tenantId, siteId, [order.id])
    : new Map<string, PickLineCoverage>();
  return open.flatMap((line): OpenPartStock[] => {
    if (line.part_execution_status === 'REQUESTED') {
      const missingQty = line.quantity?.toNumber() ?? 0;
      return [{ lineId: line.id, state: 'MISSING', missingQty }];
    }
    const covered = coverage.get(line.id);
    return covered ? coveredLineStock(line.id, covered) : [];
  });
}

/** List rows with the missing part lines their blocker reads; invoiced and cancelled orders have no blocker. */
export async function withMissingPartLineIds<
  T extends MissingPartsOrder & { status: string },
>(
  db: Prisma.TransactionClient | PrismaService,
  tenantId: string,
  siteId: string,
  orders: readonly T[],
): Promise<Array<T & { missingPartLineIds: Set<string> }>> {
  const missingPartLineIds = await findMissingPartLineIds(
    db,
    tenantId,
    siteId,
    orders.filter(
      (order) => order.status !== 'INVOICED' && order.status !== 'CANCELLED',
    ),
  );
  return orders.map((order) => ({ ...order, missingPartLineIds }));
}
