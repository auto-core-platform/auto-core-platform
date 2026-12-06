import { PrismaService } from '../../prisma/prisma.service.js';
import {
  DUPLICATE_MAX_GAP_MS,
  minutesBetween,
} from './scanner-write.service.js';

/**
 * Lines with a likely duplicate booking in the last 10 minutes, with the minutes between the two bookings
 * (ADR-0044 section 7): the hint of a line's `AdditionalInfo` and of the container's `Notices`. `key` names the
 * `ScannerWrite` column that points at the line (purchase order item for accepting, put-away line for storing).
 */
export async function duplicateHintMinutes(
  prisma: PrismaService,
  tenantId: string,
  key: 'purchase_order_item_id' | 'putaway_line_id',
  lineIds: readonly string[],
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (lineIds.length === 0) {
    return result;
  }
  const flagged = await prisma.scannerWrite.findMany({
    where: {
      tenant_id: tenantId,
      [key]: { in: [...lineIds] },
      flagged_duplicate: true,
      duplicate_of_id: { not: null },
      committed_at: { gte: new Date(Date.now() - DUPLICATE_MAX_GAP_MS) },
    },
    orderBy: { committed_at: 'asc' },
    select: {
      purchase_order_item_id: true,
      putaway_line_id: true,
      committed_at: true,
      duplicate_of_id: true,
    },
  });
  const earlier = await prisma.scannerWrite.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: flagged.map((w) => w.duplicate_of_id ?? '') },
    },
    select: { id: true, committed_at: true },
  });
  const earlierAt = new Map(earlier.map((w) => [w.id, w.committed_at]));
  for (const write of flagged) {
    const at = earlierAt.get(write.duplicate_of_id ?? '');
    const lineId = write[key];
    if (lineId && at) {
      result.set(lineId, minutesBetween(write.committed_at, at));
    }
  }
  return result;
}
