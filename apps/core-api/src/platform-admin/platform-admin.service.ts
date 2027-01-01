import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  TENANT_ACCESS_REVOKED_EVENT,
  type TenantAccessRevokedEvent,
} from '../auth/scope-context/session-ended.event.js';
import {
  PLATFORM_TENANT_INACTIVE_CODE,
  PLATFORM_TENANT_NOT_FOUND_CODE,
  PLATFORM_TENANT_NAME_MAX_LENGTH,
  PLATFORM_TENANT_NAME_TOO_LONG_CODE,
  PLATFORM_TENANT_SLUG_INVALID_CODE,
  PLATFORM_TENANT_SLUG_MAX_LENGTH,
  PLATFORM_TENANT_SLUG_TOO_LONG_CODE,
  isValidTenantSlug,
  PLATFORM_TENANT_SLUG_TAKEN_CODE,
} from './platform-admin.constants.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import { TenantMemberService } from '../tenant-member/tenant-member.service.js';
import { Prisma, TenantMemberRole } from '@prisma/client';
import type { Prisma as PrismaTypes } from '@prisma/client';
import {
  CreatePlatformTenantDto,
  InvitePlatformTenantAdminDto,
  ListPlatformTenantsQueryDto,
  type PlatformTenantSortField,
  UpdatePlatformTenantDto,
} from './dto/platform-tenant.dto.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { seedPickerlInspectionTemplate } from '../prisma/fixtures/pickerl-inspection-template.fixture.js';
import { seedAnnahmeCheckInspectionTemplate } from '../prisma/fixtures/annahme-check-inspection-template.fixture.js';
import { seedVehicleEquipmentOptions } from '../vehicle/equipment/seed-vehicle-equipment-options.js';
import { advanceScopeEpoch } from '../auth/scope-epoch.js';
import { ensureSystemRoles } from '../permissions/system-roles.js';
import {
  buildSetupProgress,
  NEW_TENANT_SETUP_STEPS,
} from '../tenant-setup/tenant-setup-status.js';
import {
  loadTenantOnboarding,
  type PlatformTenantSetup,
} from './platform-tenant-onboarding.js';
import {
  mapPlatformTenantHistoryEntry,
  PLATFORM_TENANT_AUDIT_ENTITY,
  recordPlatformTenantAudit,
} from './platform-tenant.audit.js';

const PLATFORM_TENANT_HISTORY_LIMIT = 100;

type PlatformTenantRecord = PrismaTypes.TenantGetPayload<{
  include: {
    _count: {
      select: { memberships: true };
    };
  };
}>;

const MEMBER_ROLE_ORDER: readonly TenantMemberRole[] = [
  TenantMemberRole.OWNER,
  TenantMemberRole.ADMIN,
  TenantMemberRole.TECH,
  TenantMemberRole.SALES,
  TenantMemberRole.ACCOUNTING,
  TenantMemberRole.DEMO,
];

/** Unknown (future) roles sort last instead of first. */
const memberRoleRank = (role: TenantMemberRole): number => {
  const index = MEMBER_ROLE_ORDER.indexOf(role);
  return index === -1 ? MEMBER_ROLE_ORDER.length : index;
};

@Injectable()
export class PlatformAdminService {
  constructor(
    private readonly systemPrisma: SystemPrismaService,
    private readonly prisma: PrismaService,
    private readonly tenantMembers: TenantMemberService,
    @Optional()
    @Inject(EventEmitter2)
    private readonly events?: EventEmitter2,
  ) {}

  async findAll(query: ListPlatformTenantsQueryDto) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 25));
    const skip = (page - 1) * limit;
    const where = this.buildTenantWhere(query);

    const [tenants, total] = await Promise.all([
      this.systemPrisma.tenant.findMany({
        where,
        include: {
          _count: {
            select: { memberships: true },
          },
        },
        orderBy: this.buildTenantOrderBy(query),
        skip,
        take: limit,
      }),
      this.systemPrisma.tenant.count({ where }),
    ]);

    const setups = await loadTenantOnboarding(
      this.systemPrisma,
      this.prisma,
      tenants.map((tenant) => tenant.id),
    );

    return {
      data: tenants.map((tenant) =>
        this.mapTenant(tenant, setups.get(tenant.id)),
      ),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async create(dto: CreatePlatformTenantDto, actor: AuthenticatedUser) {
    this.assertNameLength(dto.name);
    this.assertValidSlug(dto.slug);
    try {
      const tenant = await this.systemPrisma.$transaction(async (tx) => {
        const createdTenant = await tx.tenant.create({
          data: {
            name: dto.name.trim(),
            slug: dto.slug.trim().toLowerCase(),
          },
          include: {
            _count: {
              select: { memberships: true },
            },
          },
        });

        await tx.financeSettings.create({
          data: this.buildDefaultFinanceSettings(createdTenant.id),
        });
        await seedPickerlInspectionTemplate(tx, createdTenant.id);
        await seedAnnahmeCheckInspectionTemplate(tx, createdTenant.id);
        await seedVehicleEquipmentOptions(tx, createdTenant.id);
        await ensureSystemRoles(tx, createdTenant.id);
        await recordPlatformTenantAudit(tx.auditLog, {
          actor,
          tenantId: createdTenant.id,
          action: 'CREATE',
          before: null,
          after: createdTenant,
        });

        return createdTenant;
      });

      // A tenant that was just created has no members, legal entities, sites or orders yet.
      return this.mapTenant(tenant, {
        onboarding: buildSetupProgress(NEW_TENANT_SETUP_STEPS),
        hasOwner: false,
      });
    } catch (error) {
      throw await this.mapPersistenceError(error, dto.slug);
    }
  }

  async listMembers(id: string) {
    const tenant = await this.systemPrisma.tenant.findFirst({
      where: { id },
      select: { id: true },
    });
    if (!tenant) {
      throw new NotFoundException({
        code: PLATFORM_TENANT_NOT_FOUND_CODE,
        message: 'Tenant not found.',
      });
    }
    const members = await this.systemPrisma.tenantMember.findMany({
      where: { tenant_id: tenant.id },
      select: {
        id: true,
        role: true,
        is_active: true,
        createdAt: true,
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            firebaseUid: true,
          },
        },
      },
    });
    const statuses = await this.tenantMembers.resolveMemberInvitationStatuses(
      members.map((member) => member.user.firebaseUid),
    );
    return members
      .map((member) => ({
        id: member.id,
        userId: member.user.id,
        email: member.user.email,
        displayName:
          [member.user.firstName, member.user.lastName]
            .filter(Boolean)
            .join(' ') || null,
        role: member.role,
        isActive: member.is_active,
        invitationStatus: statuses.get(member.user.firebaseUid ?? '') ?? null,
        createdAt: member.createdAt,
      }))
      .sort(
        (a, b) =>
          memberRoleRank(a.role) - memberRoleRank(b.role) ||
          a.email.localeCompare(b.email),
      );
  }

  async inviteAdmin(
    id: string,
    dto: InvitePlatformTenantAdminDto,
    actor: AuthenticatedUser,
  ) {
    await this.assertTenantActive(id);
    return this.tenantMembers.inviteIntoTenantAsPlatformAdmin(id, dto, actor);
  }

  async resendInvite(id: string, memberId: string, actor: AuthenticatedUser) {
    await this.assertTenantActive(id);
    return this.tenantMembers.resendInviteAsPlatformAdmin(id, memberId, actor);
  }

  async reactivateMember(
    id: string,
    memberId: string,
    actor: AuthenticatedUser,
  ) {
    await this.assertTenantActive(id);
    return this.tenantMembers.reactivateAsPlatformAdmin(id, memberId, actor);
  }

  private async assertTenantActive(id: string): Promise<void> {
    const tenant = await this.systemPrisma.tenant.findFirst({
      where: { id },
      select: { id: true, is_active: true },
    });
    if (!tenant) {
      throw new NotFoundException({
        code: PLATFORM_TENANT_NOT_FOUND_CODE,
        message: 'Tenant not found.',
      });
    }
    if (!tenant.is_active) {
      throw new ConflictException({
        code: PLATFORM_TENANT_INACTIVE_CODE,
        message: 'Tenant is inactive.',
      });
    }
  }

  async update(
    id: string,
    dto: UpdatePlatformTenantDto,
    actor: AuthenticatedUser,
  ) {
    if (dto.name !== undefined) {
      this.assertNameLength(dto.name);
    }
    if (dto.slug !== undefined) {
      this.assertValidSlug(dto.slug);
    }
    if (dto.isActive === false && actor.tenantId === id) {
      throw new ConflictException({
        code: 'PLATFORM_TENANT_SELF_DEACTIVATION_FORBIDDEN',
      });
    }
    try {
      const { row: updatedTenant, deactivated } =
        await this.systemPrisma.$transaction(async (tx) => {
          const previous = await tx.tenant.findUnique({ where: { id } });
          const row = await tx.tenant.update({
            where: { id },
            data: {
              ...(dto.name !== undefined && { name: dto.name.trim() }),
              ...(dto.slug !== undefined && {
                slug: dto.slug.trim().toLowerCase(),
              }),
              ...(dto.isActive !== undefined && { is_active: dto.isActive }),
              ...(dto.customFieldsEnabled !== undefined && {
                custom_fields_enabled: dto.customFieldsEnabled,
              }),
              ...(dto.publicApiWriteEnabled !== undefined && {
                public_api_write_enabled: dto.publicApiWriteEnabled,
              }),
              ...(dto.counterCollectiveBillingEnabled !== undefined && {
                counter_collective_billing_enabled:
                  dto.counterCollectiveBillingEnabled,
              }),
            },
            include: {
              _count: {
                select: { memberships: true },
              },
            },
          });
          if (
            dto.isActive !== undefined &&
            previous !== null &&
            previous.is_active !== dto.isActive
          ) {
            await advanceScopeEpoch(tx, {
              kind: 'tenantAuthorization',
              tenantId: id,
            });
          }
          if (previous) {
            await recordPlatformTenantAudit(tx.auditLog, {
              actor,
              tenantId: id,
              action: 'UPDATE',
              before: previous,
              after: row,
            });
          }
          return {
            row,
            deactivated: dto.isActive === false && previous?.is_active === true,
          };
        });

      if (deactivated) {
        const event: TenantAccessRevokedEvent = { tenantId: id };
        await this.events?.emitAsync(TENANT_ACCESS_REVOKED_EVENT, event);
      }

      return this.mapTenant(
        updatedTenant,
        await this.loadSetupFor(updatedTenant.id),
      );
    } catch (error) {
      throw await this.mapPersistenceError(error, dto.slug, id);
    }
  }

  /** Platform history of one tenant, newest first (AUT-1511). */
  async findHistory(id: string) {
    const rows = await this.systemPrisma.$transaction((tx) =>
      tx.auditLog.findMany({
        where: {
          tenant_id: id,
          entity_type: PLATFORM_TENANT_AUDIT_ENTITY,
          entity_id: id,
        },
        orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
        take: PLATFORM_TENANT_HISTORY_LIMIT,
      }),
    );
    // The log stores only actor_user_id (AUT-2669): the platform actor's email is resolved at read time.
    const actorIds = [
      ...new Set(
        rows
          .map((row) => row.actor_user_id)
          .filter((value): value is string => Boolean(value)),
      ),
    ];
    const actors = actorIds.length
      ? await this.systemPrisma.user.findMany({
          where: { firebaseUid: { in: actorIds } },
          select: { firebaseUid: true, email: true },
        })
      : [];
    const emailById = new Map(
      actors.map((actor) => [actor.firebaseUid, actor.email]),
    );
    return {
      data: rows.map((row) =>
        mapPlatformTenantHistoryEntry(
          row,
          row.actor_user_id ? (emailById.get(row.actor_user_id) ?? null) : null,
        ),
      ),
    };
  }

  private buildTenantOrderBy(
    query: ListPlatformTenantsQueryDto,
  ): PrismaTypes.TenantOrderByWithRelationInput[] {
    const direction = query.sortDirection === 'desc' ? 'desc' : 'asc';
    const primaryBySortField: Record<
      PlatformTenantSortField,
      PrismaTypes.TenantOrderByWithRelationInput
    > = {
      name: { name: direction },
      slug: { slug: direction },
      isActive: { is_active: direction },
      memberCount: { memberships: { _count: direction } },
      createdAt: { created_at: direction },
    };
    const primary = query.sortField
      ? primaryBySortField[query.sortField]
      : undefined;

    // `id` keeps pages stable when the primary key ties.
    return [
      ...(primary ? [primary] : []),
      ...(query.sortField === 'createdAt'
        ? []
        : [{ created_at: 'asc' as const }]),
      { id: 'asc' },
    ];
  }

  private assertNameLength(name: string): void {
    if (name.trim().length > PLATFORM_TENANT_NAME_MAX_LENGTH) {
      throw new BadRequestException({
        code: PLATFORM_TENANT_NAME_TOO_LONG_CODE,
        message: `Tenant name must be at most ${PLATFORM_TENANT_NAME_MAX_LENGTH} characters.`,
      });
    }
  }

  private assertValidSlug(slug: string): void {
    if (slug.trim().length > PLATFORM_TENANT_SLUG_MAX_LENGTH) {
      throw new BadRequestException({
        code: PLATFORM_TENANT_SLUG_TOO_LONG_CODE,
        message: `Tenant slug must be at most ${PLATFORM_TENANT_SLUG_MAX_LENGTH} characters.`,
      });
    }
    if (!isValidTenantSlug(slug.trim().toLowerCase())) {
      throw new BadRequestException({
        code: PLATFORM_TENANT_SLUG_INVALID_CODE,
        message: 'Tenant slug must be lowercase letters, digits and hyphens.',
      });
    }
  }

  private buildTenantWhere(
    query: ListPlatformTenantsQueryDto,
  ): PrismaTypes.TenantWhereInput {
    const search = query.search?.trim();

    return {
      ...(query.onlyInactive
        ? { is_active: false }
        : query.includeInactive
          ? {}
          : { is_active: true }),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { slug: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  private buildDefaultFinanceSettings(tenantId: string) {
    return {
      tenant_id: tenantId,
      fiscal_year_start_month: 1,
      lock_date: null,
      next_invoice_number: 1,
      invoice_prefix: 'RE-{YYYY}-',
      next_sales_order_number: 1001,
      sales_order_prefix: 'SO-{YYYY}-',
      next_workshop_order_number: 1,
      workshop_order_prefix: 'WO-{YYYY}-',
    };
  }

  private async loadSetupFor(tenantId: string) {
    return (
      await loadTenantOnboarding(this.systemPrisma, this.prisma, [tenantId])
    ).get(tenantId);
  }

  private mapTenant(
    tenant: PlatformTenantRecord,
    setup: PlatformTenantSetup | undefined,
  ) {
    return {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      isActive: tenant.is_active,
      customFieldsEnabled: tenant.custom_fields_enabled,
      publicApiWriteEnabled: tenant.public_api_write_enabled,
      counterCollectiveBillingEnabled:
        tenant.counter_collective_billing_enabled,
      memberCount: tenant._count.memberships,
      onboarding: setup?.onboarding,
      hasOwner: setup?.hasOwner,
      createdAt: tenant.created_at,
      updatedAt: tenant.updated_at,
    };
  }

  /** `Tenant.slug` is the only unique column, so a P2002 means the slug is taken (AUT-1508). */
  private async mapPersistenceError(
    error: unknown,
    rawSlug: string | undefined,
    excludeTenantId?: string,
  ): Promise<Error> {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2025'
    ) {
      return new NotFoundException({
        code: PLATFORM_TENANT_NOT_FOUND_CODE,
        message: 'Tenant not found.',
      });
    }
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002' &&
      rawSlug !== undefined
    ) {
      const slug = rawSlug.trim().toLowerCase();
      const existing = await this.systemPrisma.tenant.findFirst({
        where: {
          slug,
          ...(excludeTenantId ? { id: { not: excludeTenantId } } : {}),
        },
        select: { name: true },
      });
      if (existing) {
        return new ConflictException({
          code: PLATFORM_TENANT_SLUG_TAKEN_CODE,
          message: 'This slug is already taken by another tenant.',
          existingTenantName: existing.name,
          suggestedSlug: await this.findFreeSlug(slug),
        });
      }
    }

    return error instanceof Error ? error : new Error(String(error));
  }

  private async findFreeSlug(slug: string): Promise<string> {
    const candidates = Array.from({ length: 20 }, (_, i) => `${slug}-${i + 2}`);
    const taken = await this.systemPrisma.tenant.findMany({
      where: { slug: { in: candidates } },
      select: { slug: true },
    });
    const takenSlugs = new Set(taken.map((row) => row.slug));
    return (
      candidates.find((candidate) => !takenSlugs.has(candidate)) ??
      `${slug}-${Date.now()}`
    );
  }
}
