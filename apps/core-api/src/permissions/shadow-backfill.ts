import type { TenantMemberRole } from '@prisma/client';
import type { SystemPrismaClient } from '../prisma/system-prisma.types.js';
import { acquireTenantAuthorizationLock } from './authorization-lock.js';
import { shadowStateOfLegacyRole } from './shadow-roles.js';
import { ensureSystemRoles, type SystemRoleKey } from './system-roles.js';

export type ShadowBackfillSummary = {
  tenantsCompleted: number;
  membersSeeded: number;
};

export type ShadowBackfillOptions = {
  tenantId?: string;
  tenantBatchSize?: number;
  memberBatchSize?: number;
};

type BackfillTx = Parameters<
  Parameters<SystemPrismaClient['$transaction']>[0]
>[0];

type BackfillPlan = {
  assignments: { tenant_id: string; member_id: string; role_id: string }[];
  ownerIds: string[];
  demoIds: string[];
  memberIds: string[];
};

/**
 * Idempotent shadow backfill (ADR-0034 rollout 2). Inserts the initial assignments and flags of members that
 * no authorization writer has touched yet (`authorization_version = 0`), then records completion per tenant.
 * A completed tenant is never selected again, so a later run never restores a removed assignment or
 * reinterprets a stale legacy role. Batched; each batch is one short transaction under the tenant lock.
 */
export async function backfillShadowRoles(
  db: SystemPrismaClient,
  options: ShadowBackfillOptions = {},
): Promise<ShadowBackfillSummary> {
  const summary: ShadowBackfillSummary = {
    tenantsCompleted: 0,
    membersSeeded: 0,
  };
  let ids = await pendingTenantIds(db, options);
  while (ids.length > 0) {
    for (const id of ids) {
      summary.membersSeeded += await backfillTenant(db, id, options);
      summary.tenantsCompleted += 1;
    }
    // A single-tenant run has no next page.
    ids = options.tenantId
      ? []
      : await pendingTenantIds(db, options, ids[ids.length - 1]);
  }
  return summary;
}

/** The next page of tenants without a recorded completion. */
async function pendingTenantIds(
  db: SystemPrismaClient,
  options: ShadowBackfillOptions,
  after?: string,
): Promise<string[]> {
  const tenants = await db.tenant.findMany({
    where: {
      id: options.tenantId ?? { gt: after },
      roles_shadow_backfilled_at: null,
    },
    select: { id: true },
    orderBy: { id: 'asc' },
    take: options.tenantBatchSize ?? 50,
  });
  return tenants.map((tenant) => tenant.id);
}

/** Seeds one tenant batch by batch and records completion; returns the number of members seeded. */
async function backfillTenant(
  db: SystemPrismaClient,
  tenantId: string,
  options: ShadowBackfillOptions,
): Promise<number> {
  const memberBatchSize = options.memberBatchSize ?? 500;
  let seeded = 0;
  for (;;) {
    const batch = await db.$transaction((tx) =>
      seedTenantBatch(tx, tenantId, memberBatchSize),
    );
    if (batch === 0) return seeded;
    seeded += batch;
  }
}

/** One short transaction: seeds up to `size` untouched members, or records completion when none are left. */
async function seedTenantBatch(
  tx: BackfillTx,
  tenantId: string,
  size: number,
): Promise<number> {
  await acquireTenantAuthorizationLock(tx, tenantId);
  const roleIds = await ensureSystemRoles(tx, tenantId);
  const members = await tx.tenantMember.findMany({
    where: { tenant_id: tenantId, authorization_version: 0 },
    select: { id: true, role: true },
    orderBy: { id: 'asc' },
    take: size,
  });
  if (members.length === 0) {
    await tx.tenant.update({
      where: { id: tenantId },
      data: { roles_shadow_backfilled_at: new Date() },
    });
    return 0;
  }
  const plan = planBatch(tenantId, members, roleIds);
  await tx.tenantMemberRoleAssignment.createMany({
    data: plan.assignments,
    skipDuplicates: true,
  });
  await flagMembers(tx, tenantId, plan.ownerIds, { is_owner: true });
  await flagMembers(tx, tenantId, plan.demoIds, { is_demo: true });
  await flagMembers(tx, tenantId, plan.memberIds, { authorization_version: 1 });
  return members.length;
}

function planBatch(
  tenantId: string,
  members: { id: string; role: TenantMemberRole }[],
  roleIds: Map<SystemRoleKey, string>,
): BackfillPlan {
  const states = members.map((member) => ({
    id: member.id,
    state: shadowStateOfLegacyRole(member.role),
  }));
  return {
    assignments: states.flatMap(({ id, state }) =>
      state.roleKeys.map((key) => ({
        tenant_id: tenantId,
        member_id: id,
        role_id: roleIds.get(key)!,
      })),
    ),
    ownerIds: states.filter(({ state }) => state.isOwner).map(({ id }) => id),
    demoIds: states.filter(({ state }) => state.isDemo).map(({ id }) => id),
    memberIds: states.map(({ id }) => id),
  };
}

async function flagMembers(
  tx: BackfillTx,
  tenantId: string,
  ids: string[],
  data: { is_owner?: true; is_demo?: true; authorization_version?: number },
): Promise<void> {
  if (ids.length === 0) return;
  await tx.tenantMember.updateMany({
    where: { tenant_id: tenantId, id: { in: ids } },
    data,
  });
}
