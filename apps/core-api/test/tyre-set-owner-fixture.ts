import { PrismaService } from '../src/prisma/prisma.service.js';
import { createTenantAwarePrisma } from './tenant-test-utils.js';

/** Tenant-scoped client, main site and one private customer for direct `tyreSet.create` fixtures. */
export async function createTyreSetOwner(
  basePrisma: PrismaService,
  tenantId: string,
  lastName: string,
) {
  const db = createTenantAwarePrisma(basePrisma, tenantId);
  const site = await db.site.findFirstOrThrow({
    where: { tenant_id: tenantId, code: 'MAIN' },
  });
  const customer = await db.customer.create({
    data: {
      tenant_id: tenantId,
      first_name: 'Customer',
      last_name: lastName,
      type: 'PRIVATE',
    },
  });
  return { db, siteId: site.id, customerId: customer.id };
}
