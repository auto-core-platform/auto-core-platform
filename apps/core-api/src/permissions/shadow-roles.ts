import type { Prisma, TenantMemberRole } from '@prisma/client';
import { isPermissionId, type PermissionId } from './permission-catalogue.js';
import {
  grantedPermissions,
  isPartsClerk,
  legacyAccess,
  memberGrantSelect,
  type MemberGrants,
} from './permission-resolver.js';
import { acquireTenantAuthorizationLock } from './authorization-lock.js';
import {
  SYSTEM_ROLE_KEYS,
  ensureSystemRoles,
  type SystemRoleKey,
} from './system-roles.js';

/** ADR-0034 rollout 2 shadow data. Authorization still reads the legacy role; nothing here grants access. */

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
      roleAssignments: { select: { role_id: true } },
    },
  });
  if (!member) return;
  const roleIds = await ensureSystemRoles(tx, input.tenantId);

  const want = shadowStateOfLegacyRole(member.role);
  const wantRoleIds = new Set(want.roleKeys.map((key) => roleIds.get(key)!));
  const haveRoleIds = new Set(member.roleAssignments.map((a) => a.role_id));
  const staleRoleIds = [...haveRoleIds].filter((id) => !wantRoleIds.has(id));
  const missingRoleIds = [...wantRoleIds].filter((id) => !haveRoleIds.has(id));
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
  roleKeys: readonly string[];
  permissions: ReadonlySet<PermissionId>;
};

/** The stored permissions of an assigned role, plus the member's own grants if it is a system role. */
function permissionsOfAssignedRole(
  role: { system_key: string | null; permission_ids: string[] },
  grants: Omit<MemberGrants, 'role'>,
): PermissionId[] {
  const key = SYSTEM_ROLE_KEYS.find((known) => known === role.system_key);
  return [
    ...role.permission_ids.filter(isPermissionId),
    ...(key ? grantedPermissions({ role: key, ...grants }) : []),
  ];
}

type ShadowReadTx = Pick<Prisma.TransactionClient, 'tenantMember'>;

/**
 * Shadow resolver for comparison against the legacy adapter: the union of active assigned roles with the
 * member's own grants for them, plus the OWNER and DEMO baselines. The DEMO request mask stays the caller's job
 * (`isDemo`). Not used for decisions.
 */
export async function resolveShadowAccess(
  db: ShadowReadTx,
  tenantId: string,
  memberId: string,
): Promise<ShadowAccess | null> {
  const member = await db.tenantMember.findFirst({
    where: { id: memberId, tenant_id: tenantId },
    select: {
      is_active: true,
      is_owner: true,
      is_demo: true,
      ...memberGrantSelect(tenantId),
      roleAssignments: {
        select: {
          role: {
            select: { is_active: true, system_key: true, permission_ids: true },
          },
        },
      },
    },
  });
  if (!member) return null;
  const permissions = new Set<PermissionId>();
  const roleKeys: string[] = [];
  if (member.is_active) {
    for (const { role } of member.roleAssignments) {
      if (!role.is_active) continue;
      if (role.system_key) roleKeys.push(role.system_key);
      permissionsOfAssignedRole(role, {
        can_collect_payment: member.can_collect_payment,
        can_approve_dunning: member.can_approve_dunning,
        is_parts_clerk: isPartsClerk(member),
      }).forEach((id) => permissions.add(id));
    }
    if (member.is_owner) {
      legacyAccess('OWNER').permissions.forEach((id) => permissions.add(id));
    }
    if (member.is_demo) {
      legacyAccess('DEMO').permissions.forEach((id) => permissions.add(id));
    }
  }
  return {
    isOwner: member.is_owner,
    isDemo: member.is_demo,
    roleKeys,
    permissions,
  };
}
