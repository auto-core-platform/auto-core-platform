import type { PrismaService } from '../prisma/prisma.service.js';
import type { SystemPrismaService } from '../prisma/system-prisma.service.js';
import {
  buildSetupProgress,
  loadTenantSetupStatus,
  type TenantSetupProgress,
} from '../tenant-setup/tenant-setup-status.js';

export type PlatformTenantSetup = {
  onboarding: TenantSetupProgress;
  /** An active member holds the OWNER role; only an owner can appoint another (AUT-3230). */
  hasOwner: boolean;
};

/**
 * Tenant-scoped tables cannot be read across tenants, so each tenant is read in its own context.
 * The reads of one tenant run one after another (plus one parallel trio), which bounds the
 * connections a page of 100 tenants takes from the shared pool.
 */
export const TENANT_READ_CONCURRENCY = 4;

/**
 * Setup progress per tenant for the platform (SUPER_ADMIN): counts and done flags only,
 * never ids or other tenant content. Owners come from the system client (filtered by
 * `tenant_id`), the setup status from each tenant's own context.
 */
export async function loadTenantOnboarding(
  systemPrisma: SystemPrismaService,
  prisma: PrismaService,
  tenantIds: string[],
): Promise<Map<string, PlatformTenantSetup>> {
  const result = new Map<string, PlatformTenantSetup>();
  if (tenantIds.length === 0) return result;
  const owners = await systemPrisma.tenantMember.findMany({
    where: { tenant_id: { in: tenantIds }, is_active: true, is_owner: true },
    distinct: ['tenant_id'],
    select: { tenant_id: true },
  });
  const ownedIds = new Set(owners.map((row) => row.tenant_id));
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
          result.set(id, {
            hasOwner: ownedIds.has(id),
            onboarding: buildSetupProgress(status.steps),
          });
        }),
    );
  }
  return result;
}
