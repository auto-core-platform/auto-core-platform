import { InventoryCountStatus, StockAdjustmentReason } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

const SELECT = {
  id: true,
  quantity: true,
  cost_basis: true,
  movement_group_id: true,
} as const;

/**
 * Ledger rows of stocktakes dated on or before `date` but booked at or after `cutoff`, including later
 * reversals and the valued rows of a revaluation pair (same movement group as its counter-booking).
 */
export async function findLateCountRows(
  prisma: PrismaService,
  input: {
    tenantId: string;
    siteIds: string[];
    date: string;
    cutoff: Date;
  },
) {
  const { tenantId, siteIds, date, cutoff } = input;
  const counts = await prisma.inventoryCount.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: siteIds },
      status: InventoryCountStatus.POSTED,
      effective_date: { lte: new Date(`${date}T00:00:00.000Z`) },
      posted_at: { gte: cutoff },
    },
    select: { count_number: true },
  });
  if (counts.length === 0) return [];

  const booked = await prisma.inventoryTransaction.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: siteIds },
      reference_id: { in: counts.map((c) => c.count_number) },
      reason: StockAdjustmentReason.INVENTORY_COUNT,
      createdAt: { gte: cutoff },
    },
    select: {
      ...SELECT,
      reversed_by: {
        where: { tenant_id: tenantId },
        select: SELECT,
      },
    },
  });
  const reversals = booked.flatMap((row) => row.reversed_by);
  const groups = reversals.flatMap((row) => row.movement_group_id ?? []);
  const revalued =
    groups.length === 0
      ? []
      : await prisma.inventoryTransaction.findMany({
          where: {
            tenant_id: tenantId,
            site_id: { in: siteIds },
            movement_group_id: { in: groups },
          },
          select: SELECT,
        });
  return [
    ...new Map(
      [...booked, ...reversals, ...revalued].map((row) => [row.id, row]),
    ).values(),
  ];
}
