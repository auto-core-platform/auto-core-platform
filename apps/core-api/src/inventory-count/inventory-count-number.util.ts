import type { Prisma } from '@prisma/client';

export function formatInventoryCountNumber(
  year: number,
  suffix: number,
): string {
  return `IV-${year}-${suffix.toString().padStart(4, '0')}`;
}

/**
 * IV-YYYY-NNNN from the tenant/year counter (ADR-0009). The upsert increments
 * atomically, so concurrent creates in one tenant get distinct numbers.
 */
export async function allocateInventoryCountNumber(
  tx: Prisma.TransactionClient,
  tenantId: string,
  now: Date = new Date(),
): Promise<string> {
  const year = now.getFullYear();
  const sequence = await tx.inventoryCountSequence.upsert({
    where: { tenant_id_year: { tenant_id: tenantId, year } },
    update: { current: { increment: 1 } },
    create: { tenant_id: tenantId, year, current: 1 },
  });
  return formatInventoryCountNumber(year, sequence.current);
}
