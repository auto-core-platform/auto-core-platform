import { ConflictException } from '@nestjs/common';
import { Prisma, TyreSetStatus } from '@prisma/client';

export const CUSTOMER_ERASE_TYRE_SETS_STORED =
  'CUSTOMER_ERASE_TYRE_SETS_STORED';

/** Where a blocker is cleared, as the refusal and the erasure status name it. */
export interface ErasureBlockerPage {
  id: string;
  number: string;
  href: string;
  /** The page only shows it at its own site. */
  siteId: string;
  siteName: string;
}

/** The customer's wheels still in storage (AUT-4169). Sets of every site of the tenant count. */
export async function findStoredTyreSets(
  client: Pick<Prisma.TransactionClient, 'tyreSet'>,
  tenantId: string,
  customerId: string,
): Promise<ErasureBlockerPage[]> {
  // site-scope-exempt: erasure blockers are tenant-wide (AUT-4169)
  const sets = await client.tyreSet.findMany({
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
  return sets.map((set) => ({
    id: set.id,
    number: set.number,
    href: `/workshop/tyre-storage/${set.id}`,
    siteId: set.site_id,
    siteName: set.site.name,
  }));
}

/** Refusal while the customer's wheels are still in storage (AUT-4169): afterwards nobody could reach the owner. */
export function storedTyreSetsException(
  tyreSets: ErasureBlockerPage[],
): ConflictException {
  return new ConflictException({
    code: CUSTOMER_ERASE_TYRE_SETS_STORED,
    message:
      'Tyre sets of this customer are still in storage. Check out or dispose of them first.',
    count: tyreSets.length,
    numbers: tyreSets.map((set) => set.number).join(', '),
    tyreSets,
  });
}
