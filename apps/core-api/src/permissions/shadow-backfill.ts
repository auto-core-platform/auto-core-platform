import type { TenantMemberRole } from '@prisma/client';
import type { SystemPrismaClient } from '../prisma/system-prisma.types.js';
import { acquireTenantAuthorizationLock } from './authorization-lock.js';
import { shadowStateOfLegacyRole } from './shadow-roles.js';
import { ensureSystemRoles, type SystemRoleKey } from './system-roles.js';

/** Steps of this backfill: 1 seeds roles, assignments and flags (AUT-867), 2 assigns ACCOUNTING (AUT-4916). */
export const SHADOW_BACKFILL_REVISION = 2;

export type ShadowBackfillSummary = {
  tenantsCompleted: number;
  membersSeeded: number;
  /** Members of the legacy role ACCOUNTING that got their missing assignment (AUT-4916). */
  accountingAssigned: number;
};

export type ShadowBackfillOptions = {
  tenantId?: string;
  tenantBatchSize?: number;
  memberBatchSize?: number;
};

type BackfillTx = Parameters<
  Parameters<SystemPrismaClient['$transaction']>[0]
>[0];

/** Which of the two backfill steps a tenant has not recorded as completed. */
type PendingTenant = {
  id: string;
  roles_shadow_done_at: Date | null;
  roles_accounting_done_at: Date | null;
};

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
 *
 * ACCOUNTING became a system role later (AUT-4916), after members had been seeded without an assignment.
 * A second step with its own completion marker adds it, also in tenants whose first step is completed.
 */
export async function backfillShadowRoles(
  db: SystemPrismaClient,
  options: ShadowBackfillOptions = {},
): Promise<ShadowBackfillSummary> {
  const summary: ShadowBackfillSummary = {
    tenantsCompleted: 0,
    membersSeeded: 0,
    accountingAssigned: 0,
  };
  const size = options.memberBatchSize ?? 500;
  let tenants = await pendingTenants(db, options);
  while (tenants.length > 0) {
    for (const tenant of tenants) {
      if (!tenant.roles_shadow_done_at) {
        summary.membersSeeded += await runBatches(db, (tx) =>
          seedTenantBatch(tx, tenant.id, size),
        );
      }
      if (!tenant.roles_accounting_done_at) {
        summary.accountingAssigned += await runBatches(db, (tx) =>
          assignAccountingBatch(tx, tenant.id, size),
        );
      }
      summary.tenantsCompleted += 1;
    }
    // A single-tenant run has no next page.
    tenants = options.tenantId
      ? []
      : await pendingTenants(db, options, tenants[tenants.length - 1].id);
  }
  return summary;
}

/** The next page of tenants without a recorded completion of both steps. */
async function pendingTenants(
  db: SystemPrismaClient,
  options: ShadowBackfillOptions,
  after?: string,
): Promise<PendingTenant[]> {
  return db.tenant.findMany({
    where: {
      id: options.tenantId ?? { gt: after },
      OR: [{ roles_shadow_done_at: null }, { roles_accounting_done_at: null }],
    },
    select: {
      id: true,
      roles_shadow_done_at: true,
      roles_accounting_done_at: true,
    },
    orderBy: { id: 'asc' },
    take: options.tenantBatchSize ?? 50,
  });
}

/** Runs one step batch by batch, each in its own transaction, until a batch finds no member; returns the total. */
async function runBatches(
  db: SystemPrismaClient,
  step: (tx: BackfillTx) => Promise<number>,
): Promise<number> {
  let total = 0;
  for (;;) {
    const batch = await db.$transaction(step);
    if (batch === 0) return total;
    total += batch;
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
      data: { roles_shadow_done_at: new Date() },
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

/**
 * One short transaction: assigns the ACCOUNTING role to up to `size` members of that legacy role without it,
 * or records completion when none are left. The marker is read under the lock, so a second run that started
 * before the completion does not restore an assignment removed since.
 */
async function assignAccountingBatch(
  tx: BackfillTx,
  tenantId: string,
  size: number,
): Promise<number> {
  await acquireTenantAuthorizationLock(tx, tenantId);
  const pending = await tx.tenant.findFirst({
    where: { id: tenantId, roles_accounting_done_at: null },
    select: { id: true },
  });
  if (!pending) return 0;
  const roleId = (await ensureSystemRoles(tx, tenantId)).get('ACCOUNTING')!;
  const members = await tx.tenantMember.findMany({
    where: {
      tenant_id: tenantId,
      role: 'ACCOUNTING',
      roleAssignments: { none: { role_id: roleId } },
    },
    select: { id: true },
    orderBy: { id: 'asc' },
    take: size,
  });
  if (members.length === 0) {
    await tx.tenant.update({
      where: { id: tenantId },
      data: { roles_accounting_done_at: new Date() },
    });
    return 0;
  }
  await tx.tenantMemberRoleAssignment.createMany({
    data: members.map(({ id }) => ({
      tenant_id: tenantId,
      member_id: id,
      role_id: roleId,
    })),
    skipDuplicates: true,
  });
  await tx.tenantMember.updateMany({
    where: { tenant_id: tenantId, id: { in: members.map(({ id }) => id) } },
    data: { authorization_version: { increment: 1 } },
  });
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
