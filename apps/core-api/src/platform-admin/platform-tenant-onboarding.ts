import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SystemPrismaService } from '../prisma/system-prisma.service.js';

export const PLATFORM_ONBOARDING_STEP_IDS = [
  'adminInvited',
  'legalEntity',
  'site',
  'financeSettings',
  'firstData',
] as const;

export type PlatformOnboardingStepId =
  (typeof PLATFORM_ONBOARDING_STEP_IDS)[number];

export type PlatformTenantOnboarding = {
  steps: Record<PlatformOnboardingStepId, boolean>;
  doneCount: number;
  totalCount: number;
  nextStep: PlatformOnboardingStepId | null;
};

export type PlatformTenantSetup = {
  onboarding: PlatformTenantOnboarding;
  /** An active member holds the OWNER role; only an owner can appoint another (AUT-3230). */
  hasOwner: boolean;
};

type CountRow = { tenant_id: string };

function toIdSet(rows: CountRow[]): Set<string> {
  return new Set(rows.map((row) => row.tenant_id));
}

export const NEW_TENANT_STEPS: Record<PlatformOnboardingStepId, boolean> = {
  adminInvited: false,
  legalEntity: false,
  site: false,
  financeSettings: false,
  firstData: false,
};

export function buildOnboarding(
  steps: Record<PlatformOnboardingStepId, boolean>,
): PlatformTenantOnboarding {
  const doneCount = PLATFORM_ONBOARDING_STEP_IDS.filter(
    (id) => steps[id],
  ).length;
  return {
    steps,
    doneCount,
    totalCount: PLATFORM_ONBOARDING_STEP_IDS.length,
    nextStep: PLATFORM_ONBOARDING_STEP_IDS.find((id) => !steps[id]) ?? null,
  };
}

/**
 * Tenant-scoped models are not on the system client, so rows of legal entities and customers
 * are read through PrismaService under a system actor bound to exactly that tenant.
 */
async function tenantHasRows(
  prisma: PrismaService,
  tenantId: string,
): Promise<{ legalEntity: boolean; customer: boolean }> {
  return TenantContextStorage.run(async () => {
    TenantContextStorage.setUser({
      userId: 'platform-onboarding-progress',
      email: 'platform-onboarding@system.local',
      tenantId,
      role: 'SYSTEM',
    });
    const [legalEntity, customer] = await Promise.all([
      prisma.legalEntity.findFirst({ select: { id: true } }),
      prisma.customer.findFirst({ select: { id: true } }),
    ]);
    return { legalEntity: legalEntity !== null, customer: customer !== null };
  });
}

/**
 * Tenant-scoped tables cannot be read across tenants (the system-client allowlist may not grow), so
 * each tenant costs 2 reads. At most TENANT_READ_CONCURRENCY tenants are read at once, so a page of
 * 100 tenants holds at most 2 * TENANT_READ_CONCURRENCY connections of the shared pool.
 */
export const TENANT_READ_CONCURRENCY = 4;

async function tenantRowsInBatches(
  prisma: PrismaService,
  tenantIds: string[],
): Promise<{ legalEntity: boolean; customer: boolean }[]> {
  const rows: { legalEntity: boolean; customer: boolean }[] = [];
  for (
    let start = 0;
    start < tenantIds.length;
    start += TENANT_READ_CONCURRENCY
  ) {
    const batch = tenantIds.slice(start, start + TENANT_READ_CONCURRENCY);
    rows.push(
      ...(await Promise.all(batch.map((id) => tenantHasRows(prisma, id)))),
    );
  }
  return rows;
}

/**
 * Setup progress per tenant. Members, sites and finance settings come from the system client
 * (filtered by `tenant_id`, SUPER_ADMIN endpoints only); legal entities and customers per tenant context.
 */
export async function loadTenantOnboarding(
  prisma: SystemPrismaService,
  tenantPrisma: PrismaService,
  tenantIds: string[],
): Promise<Map<string, PlatformTenantSetup>> {
  const result = new Map<string, PlatformTenantSetup>();
  if (tenantIds.length === 0) return result;
  const scope = { tenant_id: { in: tenantIds } };
  const distinct = {
    distinct: ['tenant_id' as const],
    select: { tenant_id: true as const },
  };

  const [admins, sites, finance, tenantRows] = await Promise.all([
    prisma.tenantMember.findMany({
      where: { ...scope, is_active: true, role: { in: ['OWNER', 'ADMIN'] } },
      distinct: ['tenant_id', 'role'],
      select: { tenant_id: true, role: true },
    }),
    prisma.site.findMany({ where: scope, ...distinct }),
    prisma.financeSettings.findMany({
      where: scope,
      select: {
        tenant_id: true,
        lock_date: true,
        next_invoice_number: true,
        next_sales_order_number: true,
        next_workshop_order_number: true,
      },
    }),
    tenantRowsInBatches(tenantPrisma, tenantIds),
  ]);

  const adminIds = toIdSet(admins);
  const ownedIds = toIdSet(admins.filter((row) => row.role === 'OWNER'));
  const siteIds = toIdSet(sites);
  // Finance settings are created with every tenant; configured = numbering or lock date in use.
  const financeInUse = new Set(
    finance
      .filter(
        (row) =>
          row.lock_date !== null ||
          row.next_invoice_number > 1 ||
          row.next_sales_order_number > 1001 ||
          row.next_workshop_order_number > 1,
      )
      .map((row) => row.tenant_id),
  );

  for (const [index, id] of tenantIds.entries()) {
    const rows = tenantRows[index];
    result.set(id, {
      hasOwner: ownedIds.has(id),
      onboarding: buildOnboarding({
        adminInvited: adminIds.has(id),
        legalEntity: rows?.legalEntity ?? false,
        site: siteIds.has(id),
        financeSettings: financeInUse.has(id),
        firstData: rows?.customer ?? false,
      }),
    });
  }
  return result;
}
