import { Injectable } from '@nestjs/common';
import type { Prisma, TenantRole } from '@prisma/client';
import { advanceScopeEpoch } from '../auth/scope-epoch.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { withIdTieBreak } from '../common/utils/stable-order-by.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { acquireTenantAuthorizationLock } from '../permissions/authorization-lock.js';
import { isPermissionId } from '../permissions/permission-catalogue.js';
import { systemRoleDefinitions } from '../permissions/system-roles.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateTenantRoleDto,
  ListTenantRolesQueryDto,
  RoleTemplatesResponseDto,
  TenantRoleMembersResponseDto,
  TenantRoleResponseDto,
  UpdateTenantRoleDto,
} from './dto/tenant-role.dto.js';
import {
  ROLE_TEMPLATE_KEYS,
  ROLE_TEMPLATES,
  isRoleTemplateKey,
  newTemplatePermissions,
} from './role-templates.js';
import { recordRoleAudit } from './tenant-role.audit.js';
import {
  roleArchived,
  roleInUse,
  roleNameTaken,
  roleNotFound,
  roleProtected,
  roleVersionConflict,
  unknownPermission,
} from './tenant-role.errors.js';
import { assertHeld, requireRoleManager } from './tenant-role.policy.js';

const PAGE_SIZE = 50;

/** Custom tenant roles: list, create, edit and archive (ADR-0034 §3, §4 and §8). */
@Injectable()
export class TenantRoleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly dashboardRealtime: DashboardRealtimeService,
  ) {}

  async findAll(query: ListTenantRolesQueryDto) {
    const actor = this.actor();
    await requireRoleManager(this.prisma, actor, 'role.manage');
    const page = query.page ?? 1;
    const limit = query.limit ?? PAGE_SIZE;
    const where: Prisma.TenantRoleWhereInput = {
      tenant_id: actor.tenantId,
      ...(query.includeArchived ? {} : { is_active: true }),
    };
    const [total, roles] = await Promise.all([
      this.prisma.tenantRole.count({ where }),
      this.prisma.tenantRole.findMany({
        where,
        orderBy: withIdTieBreak<Prisma.TenantRoleOrderByWithRelationInput>([
          { system_key: { sort: 'asc', nulls: 'last' } },
          { name: 'asc' },
        ]),
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    const counts = await this.memberCounts(
      actor.tenantId,
      roles.map((role) => role.id),
    );
    return {
      data: roles.map((role) => toRoleResponse(role, counts.get(role.id) ?? 0)),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  /** The ready-made roles to copy (AUT-4919). Which of their rights the actor lacks follows from their own. */
  async findTemplates(): Promise<RoleTemplatesResponseDto> {
    await requireRoleManager(this.prisma, this.actor(), 'role.manage');
    return {
      data: ROLE_TEMPLATE_KEYS.map((key) => ({
        key,
        permissionIds: [...ROLE_TEMPLATES[key]].sort(),
      })),
    };
  }

  /** Who an edit of the role affects, named before it is saved (ADR-0034 §6). */
  async findMembers(id: string): Promise<TenantRoleMembersResponseDto> {
    const actor = this.actor();
    await requireRoleManager(this.prisma, actor, 'role.manage');
    const role = await this.prisma.tenantRole.findFirst({
      where: { id, tenant_id: actor.tenantId },
      select: { id: true },
    });
    if (!role) throw roleNotFound();
    const members = await this.prisma.tenantMember.findMany({
      where: {
        tenant_id: actor.tenantId,
        roleAssignments: { some: { role_id: id } },
      },
      orderBy: withIdTieBreak<Prisma.TenantMemberOrderByWithRelationInput>([
        { user: { email: 'asc' } },
      ]),
      select: {
        id: true,
        is_active: true,
        user: { select: { email: true, firstName: true, lastName: true } },
      },
    });
    return {
      data: members.map((member) => ({
        memberId: member.id,
        email: member.user.email,
        firstName: member.user.firstName,
        lastName: member.user.lastName,
        isActive: member.is_active,
      })),
    };
  }

  async create(dto: CreateTenantRoleDto): Promise<TenantRoleResponseDto> {
    const actor = this.actor();
    const permissionIds = knownPermissions(dto.permissionIds);
    const role = await this.prisma.$transaction(async (tx) => {
      await acquireTenantAuthorizationLock(tx, actor.tenantId);
      const access = await requireRoleManager(tx, actor, 'role.manage');
      assertHeld(permissionIds, access);
      await assertNameFree(tx, actor.tenantId, dto.name);
      const created = await tx.tenantRole.create({
        data: {
          tenant_id: actor.tenantId,
          name: dto.name,
          permission_ids: permissionIds,
          ...templateOrigin(dto.templateKey),
        },
      });
      await recordRoleAudit(tx, {
        user: this.tenantContext.getAuthenticatedUser(),
        model: 'TenantRole',
        entityId: created.id,
        before: null,
        after: roleSnapshot(created),
      });
      return created;
    });
    return toRoleResponse(role, 0);
  }

  /** An edit of a shared role is a permission change for every assigned member. */
  async update(
    id: string,
    dto: UpdateTenantRoleDto,
  ): Promise<TenantRoleResponseDto> {
    const actor = this.actor();
    const permissionIds = dto.permissionIds
      ? knownPermissions(dto.permissionIds)
      : undefined;
    const result = await this.prisma.$transaction(async (tx) => {
      await acquireTenantAuthorizationLock(tx, actor.tenantId);
      const access = await requireRoleManager(tx, actor, 'role.manage');
      const role = await requireEditableRole(
        tx,
        actor.tenantId,
        id,
        dto.expectedVersion,
      );
      const resulting = permissionIds ?? role.permission_ids;
      assertHeld(resulting.filter(isPermissionId), access);
      const name = dto.name ?? role.name;
      const permissionsChanged = !sameSet(resulting, role.permission_ids);
      if (name === role.name && !permissionsChanged) {
        return { role, affected: [] };
      }
      if (name !== role.name) {
        await assertNameFree(tx, actor.tenantId, name, id);
      }
      const updated = await tx.tenantRole.update({
        where: { id, tenant_id: actor.tenantId },
        data: {
          name,
          permission_ids: resulting,
          ...reviewedTemplateRights(role, resulting),
          version: { increment: 1 },
        },
      });
      const affected = permissionsChanged
        ? await assignedUsers(tx, actor.tenantId, id)
        : [];
      for (const user of affected) {
        await advanceScopeEpoch(tx, {
          kind: 'member',
          tenantId: actor.tenantId,
          userId: user.id,
        });
      }
      await recordRoleAudit(tx, {
        user: this.tenantContext.getAuthenticatedUser(),
        model: 'TenantRole',
        entityId: id,
        before: roleSnapshot(role),
        after: roleSnapshot(updated),
      });
      return { role: updated, affected };
    });
    for (const { firebaseUid } of result.affected) {
      if (firebaseUid) this.dashboardRealtime.emitClaimsUpdated(firebaseUid);
    }
    const counts = await this.memberCounts(actor.tenantId, [id]);
    return toRoleResponse(result.role, counts.get(id) ?? 0);
  }

  /** Archive only: assignments must be removed first, and the row stays for the history. */
  async archive(
    id: string,
    expectedVersion: number,
  ): Promise<TenantRoleResponseDto> {
    const actor = this.actor();
    const role = await this.prisma.$transaction(async (tx) => {
      await acquireTenantAuthorizationLock(tx, actor.tenantId);
      await requireRoleManager(tx, actor, 'role.manage');
      const current = await requireEditableRole(
        tx,
        actor.tenantId,
        id,
        expectedVersion,
      );
      const holders = await assignedUsers(tx, actor.tenantId, id);
      if (holders.length > 0) throw roleInUse(holders.length);
      const archived = await tx.tenantRole.update({
        where: { id, tenant_id: actor.tenantId },
        data: { is_active: false, version: { increment: 1 } },
      });
      await recordRoleAudit(tx, {
        user: this.tenantContext.getAuthenticatedUser(),
        model: 'TenantRole',
        entityId: id,
        before: roleSnapshot(current),
        after: roleSnapshot(archived),
      });
      return archived;
    });
    return toRoleResponse(role, 0);
  }

  private actor() {
    return {
      tenantId: this.tenantContext.getRequiredTenantId(),
      userId: this.tenantContext.getAuthenticatedUser()?.userId ?? '',
    };
  }

  /** Distinct members per role: a member may hold one role at several sites. */
  private async memberCounts(
    tenantId: string,
    roleIds: readonly string[],
  ): Promise<ReadonlyMap<string, number>> {
    const pairs = await this.prisma.tenantMemberRoleAssignment.groupBy({
      by: ['role_id', 'member_id'],
      where: { tenant_id: tenantId, role_id: { in: [...roleIds] } },
    });
    const counts = new Map<string, number>();
    for (const { role_id } of pairs) {
      counts.set(role_id, (counts.get(role_id) ?? 0) + 1);
    }
    return counts;
  }
}

function knownPermissions(ids: readonly string[]) {
  if (!ids.every(isPermissionId)) throw unknownPermission();
  return [...ids].sort();
}

function templateOrigin(key: CreateTenantRoleDto['templateKey']) {
  return key
    ? {
        template_key: key,
        template_permission_ids: [...ROLE_TEMPLATES[key]],
      }
    : {};
}

/** A template right the role has held once was offered: taking it out again is not offered a second time. */
function reviewedTemplateRights(
  role: TenantRole,
  resulting: readonly string[],
) {
  if (!role.template_key || !isRoleTemplateKey(role.template_key)) return {};
  const offered = new Set<string>(ROLE_TEMPLATES[role.template_key]);
  return {
    template_permission_ids: [
      ...new Set([
        ...role.template_permission_ids,
        ...[...role.permission_ids, ...resulting].filter((id) =>
          offered.has(id),
        ),
      ]),
    ],
  };
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const other = new Set(b);
  return a.length === other.size && a.every((id) => other.has(id));
}

async function requireEditableRole(
  tx: Pick<Prisma.TransactionClient, 'tenantRole'>,
  tenantId: string,
  id: string,
  expectedVersion: number,
): Promise<TenantRole> {
  const role = await tx.tenantRole.findFirst({
    where: { id, tenant_id: tenantId },
  });
  if (!role) throw roleNotFound();
  if (role.system_key) throw roleProtected();
  if (role.version !== expectedVersion) throw roleVersionConflict();
  if (!role.is_active) throw roleArchived();
  return role;
}

/** There is no database constraint: the tenant authorization lock makes the check safe. */
async function assertNameFree(
  tx: Pick<Prisma.TransactionClient, 'tenantRole'>,
  tenantId: string,
  name: string,
  ownId?: string,
): Promise<void> {
  const lower = name.toLocaleLowerCase('de');
  const reserved = systemRoleDefinitions().some((role) =>
    [role.nameDe, role.nameEn].some(
      (systemName) => systemName.toLocaleLowerCase('de') === lower,
    ),
  );
  const taken =
    reserved ||
    (await tx.tenantRole.findFirst({
      where: {
        tenant_id: tenantId,
        is_active: true,
        name: { equals: escapeLike(name), mode: 'insensitive' },
        ...(ownId ? { id: { not: ownId } } : {}),
      },
      select: { id: true },
    }));
  if (taken) throw roleNameTaken();
}

async function assignedUsers(
  tx: Pick<Prisma.TransactionClient, 'tenantMember'>,
  tenantId: string,
  roleId: string,
) {
  const members = await tx.tenantMember.findMany({
    where: {
      tenant_id: tenantId,
      roleAssignments: { some: { role_id: roleId } },
    },
    select: { user: { select: { id: true, firebaseUid: true } } },
  });
  return members.map((member) => member.user);
}

function roleSnapshot(role: TenantRole) {
  return {
    name: role.name,
    permission_ids: role.permission_ids,
    version: role.version,
    is_active: role.is_active,
    ...(role.template_key ? { template_key: role.template_key } : {}),
  };
}

/** A system role's permissions come from the code; a stored row may lag behind a deploy. */
function toRoleResponse(
  role: TenantRole,
  memberCount: number,
): TenantRoleResponseDto {
  const system = systemRoleDefinitions().find(
    (definition) => definition.key === role.system_key,
  );
  return {
    id: role.id,
    name: role.name,
    permissionIds: [...(system?.permissions ?? role.permission_ids)],
    systemKey: role.system_key,
    version: role.version,
    isActive: role.is_active,
    memberCount,
    templateKey: role.template_key,
    newTemplatePermissionIds: newTemplatePermissions(role),
  };
}
