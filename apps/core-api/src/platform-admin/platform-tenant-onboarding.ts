import type { PrismaService } from '../prisma/prisma.service.js';
import {
  buildSetupProgress,
  loadTenantSetupStatus,
  type TenantSetupProgress,
} from '../tenant-setup/tenant-setup-status.js';

/**
 * Tenant-scoped tables cannot be read across tenants, so each tenant is read in its own context.
 * The reads of one tenant run one after another (plus one parallel trio), which bounds the
 * connections a page of 100 tenants takes from the shared pool.
 */
export const TENANT_READ_CONCURRENCY = 4;

/**
 * Setup progress per tenant for the platform (SUPER_ADMIN): counts and done flags only,
 * never ids or other tenant content.
 */
export async function loadTenantOnboarding(
  prisma: PrismaService,
  tenantIds: string[],
): Promise<Map<string, TenantSetupProgress>> {
  const result = new Map<string, TenantSetupProgress>();
  for (
    let start = 0;
    start < tenantIds.length;
    start += TENANT_READ_CONCURRENCY
  ) {
    await Promise.all(
      tenantIds
        .slice(start, start + TENANT_READ_CONCURRENCY)
        .map(async (id) => {
          const status = await loadTenantSetupStatus(prisma, id);
          result.set(id, buildSetupProgress(status.steps));
        }),
    );
  }
  return result;
}
