import {
  InventoryCountScope,
  InventoryCountStatus,
  type Prisma,
} from '@prisma/client';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { allocateInventoryCountNumber } from './inventory-count-number.util.js';
import type { CountPostingReservedLine } from './inventory-count-posting.plan.js';
import type { CountAccess } from './inventory-count-transitions.js';

export interface RecountCountRef {
  id: string;
  countNumber: string;
}

/**
 * AUT-3152: the lines posting left out go into a new count that is open for counting, and are marked
 * on the source count so it does not claim a booked difference for them.
 */
export async function createRecountCount(
  tx: Prisma.TransactionClient,
  access: CountAccess,
  source: { id: string; countNumber: string; blindCount: boolean },
  lines: readonly CountPostingReservedLine[],
  userId: string | null,
  now: Date = new Date(),
): Promise<RecountCountRef> {
  const { tenantId, siteId } = access;
  const countNumber = await allocateInventoryCountNumber(tx, tenantId, now);
  const created = await tx.inventoryCount.create({
    data: {
      tenant_id: tenantId,
      site_id: siteId,
      count_number: countNumber,
      description: `Nachzählung ${source.countNumber}`,
      scope: InventoryCountScope.ITEM_LIST,
      item_ids: [...new Set(lines.map((line) => line.itemId))],
      effective_date: new Date(viennaIsoDay(now)),
      blind_count: source.blindCount,
      status: InventoryCountStatus.COUNTING,
      created_by_user_id: userId,
      opened_by_user_id: userId,
      opened_at: now,
    },
    select: { id: true },
  });
  await tx.inventoryCountLine.createMany({
    data: lines.map((line) => ({
      tenant_id: tenantId,
      count_id: created.id,
      site_id: siteId,
      catalog_item_id: line.itemId,
      location_id: line.locationId,
      expected_qty_snapshot: line.currentOnHand,
      recount_requested: true,
    })),
  });
  await tx.inventoryCountLine.updateMany({
    where: {
      tenant_id: tenantId,
      count_id: source.id,
      id: { in: lines.map((line) => line.lineId) },
    },
    data: { recount_requested: true },
  });
  return { id: created.id, countNumber };
}
