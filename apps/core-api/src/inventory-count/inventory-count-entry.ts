import { Prisma } from '@prisma/client';
import { assertStockQuantityValid } from '../inventory/stock-quantity-unit.js';
import type { CountAccess } from './inventory-count-transitions.js';

/**
 * Appends one count entry for a line and sets the line's current count (ADR-0044 section 8). Entries are never
 * overwritten: a recount adds a row and the line shows the latest. The ledger position is the tenant's highest
 * `seq` of the count's site at this moment, so posting can diff against on-hand at the time of the count. The
 * caller has checked the count's status and that the line belongs to it.
 */
export async function recordCountEntry(
  tx: Prisma.TransactionClient,
  access: CountAccess,
  entry: {
    lineId: string;
    quantity: Prisma.Decimal;
    userId: string | null;
    installationId: string | null;
  },
): Promise<void> {
  const line = await tx.inventoryCountLine.findFirstOrThrow({
    where: { id: entry.lineId, tenant_id: access.tenantId },
    select: { catalog_item: { select: { unit: true } } },
  });
  assertStockQuantityValid({
    unit: line.catalog_item.unit,
    quantity: entry.quantity,
  });
  const ledgerHead = await tx.inventoryTransaction.aggregate({
    _max: { seq: true },
    where: { tenant_id: access.tenantId, site_id: access.siteId },
  });
  await tx.inventoryCountEntry.create({
    data: {
      tenant_id: access.tenantId,
      line_id: entry.lineId,
      quantity: entry.quantity,
      counted_by_user_id: entry.userId,
      installation_id: entry.installationId,
      ledger_seq_at_count: ledgerHead._max.seq ?? 0n,
    },
  });
  await tx.inventoryCountLine.update({
    where: { id: entry.lineId },
    data: { counted_qty: entry.quantity, recount_requested: false },
  });
}

/**
 * Records a 0 entry for every given line in three queries (ledger head, entries, lines), however many
 * lines there are, so a site-wide count with hundreds of uncounted bins stays inside the transaction.
 */
export async function recordZeroEntries(
  tx: Prisma.TransactionClient,
  access: CountAccess,
  entry: {
    lineIds: readonly string[];
    userId: string | null;
  },
): Promise<void> {
  if (entry.lineIds.length === 0) {
    return;
  }
  const ledgerHead = await tx.inventoryTransaction.aggregate({
    _max: { seq: true },
    where: { tenant_id: access.tenantId, site_id: access.siteId },
  });
  await tx.inventoryCountEntry.createMany({
    data: entry.lineIds.map((lineId) => ({
      tenant_id: access.tenantId,
      line_id: lineId,
      quantity: new Prisma.Decimal(0),
      counted_by_user_id: entry.userId,
      installation_id: null,
      assumed_zero: true,
      ledger_seq_at_count: ledgerHead._max.seq ?? 0n,
    })),
  });
  await tx.inventoryCountLine.updateMany({
    where: {
      id: { in: [...entry.lineIds] },
      tenant_id: access.tenantId,
      site_id: access.siteId,
    },
    data: { counted_qty: new Prisma.Decimal(0), recount_requested: false },
  });
}

/** Adds the counter to the count's finished list once; the count's status does not change. */
export async function markCounterFinished(
  tx: Prisma.TransactionClient,
  count: { id: string; finished_counter_ids: readonly string[] },
  userId: string,
): Promise<void> {
  if (!count.finished_counter_ids.includes(userId)) {
    await tx.inventoryCount.update({
      where: { id: count.id },
      data: { finished_counter_ids: { push: userId } },
    });
  }
}
