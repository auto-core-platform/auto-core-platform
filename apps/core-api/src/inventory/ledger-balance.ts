import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

export interface BalanceRow {
  id: string;
  seq: bigint;
  location_id: string;
  createdAt: Date;
}

interface BalanceScope {
  tenantId: string;
  siteId: string;
  itemId: string;
}

type Position = Pick<BalanceRow, 'seq' | 'createdAt'>;

const compare = (a: Position, b: Position) =>
  a.createdAt.getTime() - b.createdAt.getTime() ||
  (a.seq < b.seq ? -1 : a.seq > b.seq ? 1 : 0);

const before = (p: Position): Prisma.InventoryTransactionWhereInput => ({
  OR: [
    { createdAt: { lt: p.createdAt } },
    { createdAt: p.createdAt, seq: { lt: p.seq } },
  ],
});
const atOrAfter = (p: Position): Prisma.InventoryTransactionWhereInput => ({
  OR: [
    { createdAt: { gt: p.createdAt } },
    { createdAt: p.createdAt, seq: { gte: p.seq } },
  ],
});
const atOrBefore = (p: Position): Prisma.InventoryTransactionWhereInput => ({
  OR: [
    { createdAt: { lt: p.createdAt } },
    { createdAt: p.createdAt, seq: { lte: p.seq } },
  ],
});

/**
 * On-hand quantity per storage location right after each given booking.
 * Two tenant/site-scoped queries per location (opening sum, then the bookings up to the
 * newest requested one), independent of the item's total history length.
 */
export async function computeBalanceAfter(
  prisma: PrismaService,
  scope: BalanceScope,
  rows: BalanceRow[],
): Promise<Map<string, string>> {
  const byLocation = new Map<string, BalanceRow[]>();
  for (const row of rows) {
    byLocation.set(row.location_id, [
      ...(byLocation.get(row.location_id) ?? []),
      row,
    ]);
  }
  const result = new Map<string, string>();
  await Promise.all(
    [...byLocation].map(async ([locationId, group]) => {
      const sorted = [...group].sort(compare);
      const oldest = sorted[0];
      const newest = sorted[sorted.length - 1];
      const [opening, window] = await Promise.all([
        prisma.inventoryTransaction.aggregate({
          _sum: { quantity: true },
          where: {
            tenant_id: scope.tenantId,
            site_id: scope.siteId,
            item_id: scope.itemId,
            location_id: locationId,
            ...before(oldest),
          },
        }),
        prisma.inventoryTransaction.findMany({
          where: {
            tenant_id: scope.tenantId,
            site_id: scope.siteId,
            item_id: scope.itemId,
            location_id: locationId,
            AND: [atOrAfter(oldest), atOrBefore(newest)],
          },
          select: { id: true, quantity: true },
          orderBy: [{ createdAt: 'asc' }, { seq: 'asc' }],
        }),
      ]);
      let running = opening._sum.quantity ?? new Prisma.Decimal(0);
      for (const booking of window) {
        running = running.add(booking.quantity);
        result.set(booking.id, running.toString());
      }
    }),
  );
  return result;
}
