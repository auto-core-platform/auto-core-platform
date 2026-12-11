import type { Prisma } from '@prisma/client';

/** Id of the tenant's single default revenue group, or null when none is set. */
async function findDefaultRevenueGroupId(
  db: Pick<Prisma.TransactionClient, 'revenueGroup'>,
  tenantId: string,
): Promise<number | null> {
  const group = await db.revenueGroup.findFirst({
    where: { tenant_id: tenantId, is_default: true },
    select: { id: true },
  });
  return group?.id ?? null;
}

/** The explicit group id when given, otherwise the tenant default (or null). */
export async function resolveRevenueGroupId(
  db: Pick<Prisma.TransactionClient, 'revenueGroup'>,
  tenantId: string,
  explicitId: number | null | undefined,
): Promise<number | null> {
  return explicitId ?? (await findDefaultRevenueGroupId(db, tenantId));
}
