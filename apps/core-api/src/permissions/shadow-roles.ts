import type { Prisma, TenantMemberRole } from '@prisma/client';
import type { PermissionId } from './permission-catalogue.js';
import type { LegacyRole } from './operation-types.js';
import { accessOfMember, memberAccessSelect } from './permission-resolver.js';
import { acquireTenantAuthorizationLock } from './authorization-lock.js';
import { ensureSystemRoles, type SystemRoleKey } from './system-roles.js';

/**
 * ADR-0034: writers still take the legacy role as input and mirror it into flags and assignments, which are the
 * only source of authorization (rollout 3). A writer that skips the mirror gives the member no access.
 */

export type ShadowTx = Pick<
  Prisma.TransactionClient,
  'tenantRole' | 'tenantMember' | 'tenantMemberRoleAssignment' | '$executeRaw'
>;

export type ShadowState = {
  isOwner: boolean;
  isDemo: boolean;
  /** Protected system roles the member holds (ADR-0034 §3). */
  roleKeys: readonly SystemRoleKey[];
};

function systemRoleState(key: SystemRoleKey): ShadowState {
  return { isOwner: false, isDemo: false, roleKeys: [key] };
}

/** Every legacy role has an entry: a new `TenantMemberRole` without a flag or a system role fails the type check. */
const SHADOW_OF_LEGACY_ROLE: Readonly<Record<TenantMemberRole, ShadowState>> = {
  OWNER: { isOwner: true, isDemo: false, roleKeys: [] },
  DEMO: { isOwner: false, isDemo: true, roleKeys: [] },
  ADMIN: systemRoleState('ADMIN'),
  TECH: systemRoleState('TECH'),
  SALES: systemRoleState('SALES'),
  ACCOUNTING: systemRoleState('ACCOUNTING'),
};

/** The shadow a legacy role maps to. OWNER and DEMO are flags, the other roles are assignments. */
export function shadowStateOfLegacyRole(role: TenantMemberRole): ShadowState {
  return SHADOW_OF_LEGACY_ROLE[role];
}

export type ShadowSyncInput = {
  tenantId: string;
  userId: string;
  /** True when membership was created, activated or deactivated: the member fence advances then. */
  activationChanged: boolean;
  /**
   * The write did not set a legacy role, so the member's assignments and flags stay as they are: since AUT-870
   * they can hold custom roles and several system roles, which the legacy column cannot express.
   */
  keepRoles?: boolean;
};

/**
 * Mirrors the member's legacy role into assignments and flags and advances `authorization_version` when the
 * shadow or the activation changed. Call in the same transaction as the legacy write. Takes the tenant
 * authorization lock before reading authorization state.
 */
export async function syncMemberShadowFromLegacy(
  tx: ShadowTx,
  input: ShadowSyncInput,
): Promise<void> {
  await acquireTenantAuthorizationLock(tx, input.tenantId);
  const member = await tx.tenantMember.findFirst({
    where: {
      tenant_id: input.tenantId,
      user_id: input.userId,
    },
    select: {
      id: true,
      role: true,
      is_owner: true,
      is_demo: true,
      roleAssignments: { select: { role_id: true, site_id: true } },
    },
  });
  if (!member) return;
  if (input.keepRoles) {
    if (input.activationChanged) {
      await tx.tenantMember.update({
        where: { id: member.id },
        data: { authorization_version: { increment: 1 } },
      });
    }
    return;
  }
  const roleIds = await ensureSystemRoles(tx, input.tenantId);

  const want = shadowStateOfLegacyRole(member.role);
  const wantRoleIds = new Set(want.roleKeys.map((key) => roleIds.get(key)!));
  const haveRoleIds = new Set(member.roleAssignments.map((a) => a.role_id));
  // A stale role goes at every site; only an assignment without a site satisfies a wanted one (AUT-4917).
  const everySiteRoleIds = new Set(
    member.roleAssignments.filter((a) => !a.site_id).map((a) => a.role_id),
  );
  const staleRoleIds = [...haveRoleIds].filter((id) => !wantRoleIds.has(id));
  const missingRoleIds = [...wantRoleIds].filter(
    (id) => !everySiteRoleIds.has(id),
  );
  const flagsChanged =
    member.is_owner !== want.isOwner || member.is_demo !== want.isDemo;

  if (staleRoleIds.length > 0) {
    await tx.tenantMemberRoleAssignment.deleteMany({
      where: {
        tenant_id: input.tenantId,
        member_id: member.id,
        role_id: { in: staleRoleIds },
      },
    });
  }
  if (missingRoleIds.length > 0) {
    await tx.tenantMemberRoleAssignment.createMany({
      data: missingRoleIds.map((role_id) => ({
        tenant_id: input.tenantId,
        member_id: member.id,
        role_id,
      })),
      skipDuplicates: true,
    });
  }
  const changed =
    input.activationChanged ||
    flagsChanged ||
    staleRoleIds.length > 0 ||
    missingRoleIds.length > 0;
  if (changed) {
    await tx.tenantMember.update({
      where: { id: member.id },
      data: {
        is_owner: want.isOwner,
        is_demo: want.isDemo,
        authorization_version: { increment: 1 },
      },
    });
  }
}

/** Shadow sync for a write that created, reactivated or deactivated the membership. */
export async function syncActivatedMemberShadow(
  tx: ShadowTx,
  tenantId: string,
  userId: string,
): Promise<void> {
  await syncMemberShadowFromLegacy(tx, {
    tenantId,
    userId,
    activationChanged: true,
  });
}

export type ShadowAccess = {
  isOwner: boolean;
  isDemo: boolean;
  /** The strongest role held, as the resolver sees it. */
  role: LegacyRole | null;
  roleKeys: readonly string[];
  permissions: ReadonlySet<PermissionId>;
};

type ShadowReadTx = Pick<Prisma.TransactionClient, 'tenantMember'>;

/**
 * The parity report's read of one member by id, through the production access builder (`accessOfMember`). Unlike
 * the resolver it also reads inactive and expired memberships; an inactive one holds nothing.
 */
export async function resolveShadowAccess(
  db: ShadowReadTx,
  tenantId: string,
  memberId: string,
): Promise<ShadowAccess | null> {
  const member = await db.tenantMember.findFirst({
    where: { id: memberId, tenant_id: tenantId },
    select: { is_active: true, ...memberAccessSelect(tenantId) },
  });
  if (!member) return null;
  const access = member.is_active ? accessOfMember(member) : null;
  return {
    isOwner: member.is_owner,
    isDemo: member.is_demo,
    role: access?.role ?? null,
    roleKeys: member.is_active
      ? member.roleAssignments.flatMap(({ role }) =>
          role.is_active && role.system_key ? [role.system_key] : [],
        )
      : [],
    permissions: access?.permissions ?? new Set<PermissionId>(),
  };
}
