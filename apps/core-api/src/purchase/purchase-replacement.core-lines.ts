import type { Prisma } from '@prisma/client';
import {
  proposeCoreLines,
  syncLinkedCoreLines,
} from '../workshop/workshop-core-lines.js';
import type {
  StoredCoreLine,
  UndoSnapshot,
} from './purchase-replacement.snapshot.js';

type Tx = Prisma.TransactionClient;

/** Never written back: the tenant is set anew, the other two the database fills. */
const NOT_STORED = new Set(['tenant_id', 'item_no_search', 'updatedAt']);

/** The row as JSON can hold it; empty columns are left out so a restore takes their defaults. */
function storedCoreLine(row: object): StoredCoreLine {
  const json = JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(json).filter(
      ([column, value]) => value !== null && !NOT_STORED.has(column),
    ),
  ) as StoredCoreLine;
}

/**
 * A job line that now sells another article loses what belonged to the old one: its kind, core value and
 * linked lines. The new article then gets its own core charge. Returns what the undo needs.
 */
export async function replaceCoreLines(
  tx: Tx,
  tenantId: string,
  lineId: string,
): Promise<StoredCoreLine[]> {
  const where = { tenant_id: tenantId, linked_line_id: lineId };
  const old = await tx.workshopTaskLineItem.findMany({ where });
  await tx.workshopTaskLineItem.deleteMany({ where });
  await tx.workshopTaskLineItem.updateMany({
    where: { id: lineId, tenant_id: tenantId },
    data: { line_kind: null, core_value_net: null },
  });
  await proposeCoreLines(tx, { tenantId, lineIds: [lineId] });
  return old.map(storedCoreLine);
}

/** Undo: the core lines of the new article go, those of the old one come back. */
export async function restoreCoreLines(
  tx: Tx,
  tenantId: string,
  snapshot: UndoSnapshot,
): Promise<void> {
  for (const { id, coreLines } of snapshot.workshopLines) {
    // Only a retargeted line carries the list; snapshots from before it have none.
    if (!coreLines) continue;
    await tx.workshopTaskLineItem.deleteMany({
      where: { tenant_id: tenantId, linked_line_id: id },
    });
    for (const row of coreLines) {
      await tx.workshopTaskLineItem.create({
        data: {
          ...row,
          tenant_id: tenantId,
        } as unknown as Prisma.WorkshopTaskLineItemUncheckedCreateInput,
      });
    }
  }
}

/** Deposits follow the quantity their part has again. */
export async function syncTaskCoreLines(
  tx: Tx,
  tenantId: string,
  taskIds: Iterable<string>,
): Promise<void> {
  for (const taskId of new Set(taskIds)) {
    await syncLinkedCoreLines(tx, tenantId, taskId);
  }
}
