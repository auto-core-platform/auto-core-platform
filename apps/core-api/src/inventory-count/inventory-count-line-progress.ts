import type { PrismaService } from '../prisma/prisma.service.js';

export type CountLineProgress = {
  lineCount: number;
  countedLineCount: number;
};

/** Lines and counted lines per stocktake id, for the list rows (no line payload). */
export async function loadLineProgress(
  prisma: Pick<PrismaService, 'inventoryCountLine'>,
  tenantId: string,
  ids: string[],
): Promise<Map<string, CountLineProgress>> {
  const [totals, counted] = await Promise.all([
    prisma.inventoryCountLine.groupBy({
      by: ['count_id'],
      where: { tenant_id: tenantId, count_id: { in: ids } },
      _count: { _all: true },
    }),
    prisma.inventoryCountLine.groupBy({
      by: ['count_id'],
      where: {
        tenant_id: tenantId,
        count_id: { in: ids },
        counted_qty: { not: null },
      },
      _count: { _all: true },
    }),
  ]);
  const countedById = new Map(
    counted.map((row) => [row.count_id, row._count._all]),
  );
  return new Map(
    totals.map((row) => [
      row.count_id,
      {
        lineCount: row._count._all,
        countedLineCount: countedById.get(row.count_id) ?? 0,
      },
    ]),
  );
}
