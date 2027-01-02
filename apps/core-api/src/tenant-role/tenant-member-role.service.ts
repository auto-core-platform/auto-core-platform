import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { advanceScopeEpoch } from '../auth/scope-epoch.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { acquireTenantAuthorizationLock } from '../permissions/authorization-lock.js';
import { heldRolesOf } from '../permissions/member-roles.js';
import {
  loadSiteAccess,
  memberAccessSelect,
} from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TENANT_MEMBER_ERROR_CODES } from '../tenant-member/tenant-member.guards.js';
import { TenantMemberService } from '../tenant-member/tenant-member.service.js';
import type {
  MemberRolesPreviewResponseDto,
  MemberRolesResponseDto,
  PreviewMemberRolesDto,
  ReplaceMemberRolesDto,
} from './dto/tenant-role.dto.js';
import { effectivePermissionSet } from './member-roles.preview.js';
import {
  readMemberRoles,
  recordMemberRolesAudit,
} from './member-roles.read.js';
import {
  memberRolesConflict,
  roleArchived,
  roleNotFound,
  roleVersionConflict,
  siteOnlyRoles,
} from './tenant-role.errors.js';
import {
  assertAssignmentHeld,
  requireRoleManager,
  type RoleManager,
} from './tenant-role.policy.js';

type Tx = Prisma.TransactionClient;

type Wanted = {
  roleId: string;
  siteId: string | null;
  expectedRoleVersion: number;
};

const keyOf = (roleId: string, siteId: string | null) =>
  `${roleId}|${siteId ?? ''}`;

/** The role set of one member (ADR-0034 §4). The OWNER and DEMO flags are never written here. */
@Injectable()
export class TenantMemberRoleService {
  private readonly logger = new Logger(TenantMemberRoleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly dashboardRealtime: DashboardRealtimeService,
    private readonly members: TenantMemberService,
  ) {}

  async find(memberId: string): Promise<MemberRolesResponseDto> {
    const actor = this.actor();
    await requireRoleManager(this.prisma, actor, 'member.roles.manage');
    return readMemberRoles(this.prisma, actor.tenantId, memberId);
  }

  /** Nothing is written: the effective permissions now and with the given assignments. */
  async preview(
    memberId: string,
    dto: PreviewMemberRolesDto,
  ): Promise<MemberRolesPreviewResponseDto> {
    const actor = this.actor();
    await requireRoleManager(this.prisma, actor, 'member.roles.manage');
    const target = await requireTarget(this.prisma, actor.tenantId, memberId);
    const current = await readMemberRoles(
      this.prisma,
      actor.tenantId,
      memberId,
    );
    const roleIds = [
      ...current.assignments.map((entry) => entry.roleId),
      ...dto.assignments.map((entry) => entry.roleId),
    ];
    const roles = await this.prisma.tenantRole.findMany({
      where: { tenant_id: actor.tenantId, id: { in: roleIds } },
    });
    const byId = new Map(roles.map((role) => [role.id, role]));
    const resolve = (
      assignments: readonly { roleId: string; siteId?: string | null }[],
    ) =>
      assignments.map(({ roleId, siteId }) => {
        const role = byId.get(roleId);
        if (!role) throw roleNotFound();
        return { role, siteId: siteId ?? null };
      });
    return {
      before: effectivePermissionSet(target, resolve(current.assignments)),
      after: effectivePermissionSet(target, resolve(dto.assignments)),
    };
  }

  async replace(
    memberId: string,
    dto: ReplaceMemberRolesDto,
  ): Promise<MemberRolesResponseDto> {
    const actor = this.actor();
    const wanted = uniqueAssignments(dto);
    const result = await this.prisma.$transaction(async (tx) => {
      await acquireTenantAuthorizationLock(tx, actor.tenantId);
      const access = await requireRoleManager(tx, actor, 'member.roles.manage');
      const target = await requireTarget(tx, actor.tenantId, memberId);
      if (target.authorization_version !== dto.expectedMemberVersion) {
        throw memberRolesConflict();
      }
      assertMayChange(actor, access.roles ?? [], target);
      const before = await readMemberRoles(tx, actor.tenantId, memberId);
      const requested = await requireRoles(tx, actor.tenantId, wanted);
      await requireSites(tx, actor.tenantId, wanted);

      const systemKeys = new Set(
        requested
          .filter((entry) => !entry.siteId)
          .map((entry) => entry.role.system_key),
      );
      const siteBound = requested.some((entry) => entry.siteId);
      if (siteBound && !target.is_owner && ![...systemKeys].some(Boolean)) {
        throw siteOnlyRoles();
      }
      // A member grant belongs to its system role: losing the role ends it (AUT-3326, AUT-1085).
      const grants = {
        can_collect_payment:
          target.can_collect_payment &&
          requested.some((entry) => entry.role.system_key === 'SALES'),
        can_approve_dunning:
          target.can_approve_dunning &&
          requested.some((entry) => entry.role.system_key === 'ACCOUNTING'),
      };
      assertAssignmentHeld(
        { ...target, ...grants },
        requested,
        access,
        await loadSiteAccess(tx, actor),
      );

      const have = new Set(
        before.assignments.map((a) => keyOf(a.roleId, a.siteId)),
      );
      const keep = new Set(wanted.map((a) => keyOf(a.roleId, a.siteId)));
      if (have.size === keep.size && [...have].every((key) => keep.has(key))) {
        return { roles: before, changed: false, userId: target.user_id };
      }
      await writeAssignments(tx, actor.tenantId, memberId, wanted);
      await tx.tenantMember.update({
        where: { id: memberId, tenant_id: actor.tenantId },
        data: {
          ...grants,
          // The stored column is display only; it must not overstate what the member holds.
          role:
            heldRolesOf({
              is_owner: target.is_owner,
              is_demo: target.is_demo,
              roleAssignments: requested.filter((entry) => !entry.siteId),
            })[0] ?? 'TECH',
          authorization_version: { increment: 1 },
        },
      });
      await advanceScopeEpoch(tx, {
        kind: 'member',
        tenantId: actor.tenantId,
        userId: target.user_id,
      });
      const after = await readMemberRoles(tx, actor.tenantId, memberId);
      await recordMemberRolesAudit(
        tx,
        this.tenantContext.getAuthenticatedUser(),
        before,
        after,
      );
      return { roles: after, changed: true, userId: target.user_id };
    });
    if (result.changed) {
      await this.publish(result.userId);
    }
    return result.roles;
  }

  /** After commit: refresh the role claim, then tell the member's own sockets. No permissions in the event. */
  private async publish(userId: string): Promise<void> {
    try {
      await this.members.syncUserClaims(userId);
    } catch (error) {
      // The change is committed and authorization reads the database: the event must still be sent.
      this.logger.warn(
        `Claims not refreshed after a role change: ${String(error)}`,
      );
    }
    const user = await this.prisma.user.findFirst({
      where: { id: userId },
      select: { firebaseUid: true },
    });
    if (user?.firebaseUid) {
      this.dashboardRealtime.emitClaimsUpdated(user.firebaseUid);
    }
  }

  private actor(): RoleManager {
    return {
      tenantId: this.tenantContext.getRequiredTenantId(),
      userId: this.tenantContext.getAuthenticatedUser()?.userId ?? '',
    };
  }
}

function uniqueAssignments(dto: ReplaceMemberRolesDto): Wanted[] {
  const byKey = new Map<string, Wanted>();
  for (const entry of dto.assignments) {
    const siteId = entry.siteId ?? null;
    byKey.set(keyOf(entry.roleId, siteId), {
      roleId: entry.roleId,
      siteId,
      expectedRoleVersion: entry.expectedRoleVersion,
    });
  }
  return [...byKey.values()];
}

async function requireTarget(
  tx: Pick<Tx, 'tenantMember'>,
  tenantId: string,
  memberId: string,
) {
  const columns = memberAccessSelect(tenantId);
  const target = await tx.tenantMember.findFirst({
    where: { id: memberId, tenant_id: tenantId },
    select: {
      ...columns,
      user_id: true,
      user: {
        select: { ...columns.user.select, firebaseUid: true },
      },
    },
  });
  if (!target) throw roleNotFound();
  return target;
}

/** Nobody changes their own roles, and only an owner changes an owner's. */
function assertMayChange(
  actor: RoleManager,
  actorRoles: readonly string[],
  target: { is_owner: boolean; user: { firebaseUid: string | null } },
): void {
  if (target.user.firebaseUid === actor.userId) {
    throw new ForbiddenException({
      code: TENANT_MEMBER_ERROR_CODES.SELF_CHANGE_FORBIDDEN,
      message: 'You cannot change your own role or deactivate yourself.',
    });
  }
  if (target.is_owner && !actorRoles.includes('OWNER')) {
    throw new ForbiddenException({
      code: TENANT_MEMBER_ERROR_CODES.OWNER_ONLY,
      message: 'Only an owner can grant or revoke the owner role.',
    });
  }
}

/** Every role exists in this tenant, is not archived and still has the version the caller saw. */
async function requireRoles(tx: Tx, tenantId: string, wanted: Wanted[]) {
  const roles = await tx.tenantRole.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: wanted.map((entry) => entry.roleId) },
    },
  });
  const byId = new Map(roles.map((role) => [role.id, role]));
  return wanted.map(({ roleId, siteId, expectedRoleVersion }) => {
    const role = byId.get(roleId);
    if (!role) throw roleNotFound();
    if (!role.is_active) throw roleArchived();
    if (role.version !== expectedRoleVersion) throw roleVersionConflict();
    return { siteId, role };
  });
}

async function requireSites(tx: Tx, tenantId: string, wanted: Wanted[]) {
  const siteIds = [
    ...new Set(wanted.flatMap(({ siteId }) => (siteId ? [siteId] : []))),
  ];
  if (siteIds.length === 0) return;
  const found = await tx.site.count({
    where: { tenant_id: tenantId, id: { in: siteIds } },
  });
  if (found !== siteIds.length) throw roleNotFound();
}

async function writeAssignments(
  tx: Tx,
  tenantId: string,
  memberId: string,
  wanted: Wanted[],
): Promise<void> {
  await tx.tenantMemberRoleAssignment.deleteMany({
    where: { tenant_id: tenantId, member_id: memberId },
  });
  if (wanted.length === 0) return;
  await tx.tenantMemberRoleAssignment.createMany({
    data: wanted.map(({ roleId, siteId }) => ({
      tenant_id: tenantId,
      member_id: memberId,
      role_id: roleId,
      site_id: siteId,
    })),
  });
}
