import { LocationType, type Prisma } from '@prisma/client';

/**
 * The system location for held goods of a site (AUT-3543), created on first use.
 * Callers hold a lock that keeps two first uses apart.
 */
export async function ensureBlockedLocation(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
): Promise<{ id: string }> {
  const where = {
    tenant_id: tenantId,
    site_id: siteId,
    type: LocationType.blocked,
    is_system: true,
    deletedAt: null,
  };
  const existing = await tx.storageLocation.findFirst({
    where,
    select: { id: true },
  });
  return (
    existing ??
    tx.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: 'SYS-BLOCKED',
        name: 'Sperrlager',
        type: LocationType.blocked,
        is_system: true,
      },
      select: { id: true },
    })
  );
}
