import type { Prisma } from '@prisma/client';

/** RS-YYYY-NNNN from the tenant's counter of the year; the upsert increments atomically. */
export async function nextReturnNumber(
  tx: Prisma.TransactionClient,
  tenantId: string,
  year: number,
): Promise<string> {
  const row = await tx.supplierReturnSequence.upsert({
    where: { tenant_id_year: { tenant_id: tenantId, year } },
    update: { current: { increment: 1 } },
    create: { tenant_id: tenantId, year, current: 1 },
  });
  return `RS-${year}-${String(row.current).padStart(4, '0')}`;
}
