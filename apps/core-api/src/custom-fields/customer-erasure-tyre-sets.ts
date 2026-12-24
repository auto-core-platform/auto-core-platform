import { ConflictException } from '@nestjs/common';
import { Prisma, TyreSetStatus } from '@prisma/client';

export const CUSTOMER_ERASE_TYRE_SETS_STORED =
  'CUSTOMER_ERASE_TYRE_SETS_STORED';

/**
 * Refuses the erasure while the customer's wheels are still in storage (AUT-4169): afterwards nobody could reach
 * the owner. Sets of every site of the tenant count. Runs inside the erasure transaction.
 */
export async function assertNoStoredTyreSets(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
): Promise<void> {
  // site-scope-exempt: erasure blockers are tenant-wide (AUT-4169)
  const sets = await tx.tyreSet.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      status: TyreSetStatus.IN_STORAGE,
    },
    select: {
      id: true,
      number: true,
      site_id: true,
      site: { select: { name: true } },
    },
    orderBy: { number: 'asc' },
  });
  if (sets.length === 0) return;

  throw new ConflictException({
    code: CUSTOMER_ERASE_TYRE_SETS_STORED,
    message:
      'Tyre sets of this customer are still in storage. Check out or dispose of them first.',
    count: sets.length,
    numbers: sets.map((set) => set.number).join(', '),
    tyreSets: sets.map((set) => ({
      id: set.id,
      number: set.number,
      href: `/workshop/tyre-storage/${set.id}`,
      // The page only opens at the set's own site.
      siteId: set.site_id,
      siteName: set.site.name,
    })),
  });
}
