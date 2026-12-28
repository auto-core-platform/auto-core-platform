import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { findUncoveredPickLineIds } from './workshop-pick-auto-reserve.helpers.js';

export interface MissingPartsOrder {
  id: string;
  tasks: ReadonlyArray<{
    status: string;
    line_items: ReadonlyArray<{
      id: string;
      type: string;
      part_execution_status: string | null;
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
 * free stock of the site cannot cover it (`findUncoveredPickLineIds`, counting as the pick queue does) or it is bound to a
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
  const uncovered = await findUncoveredPickLineIds(db, tenantId, siteId, [
    ...new Set(toCheck.map((entry) => entry.orderId)),
  ]);
  for (const { lineId } of toCheck) {
    if (uncovered.has(lineId)) missing.add(lineId);
  }
  return missing;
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
