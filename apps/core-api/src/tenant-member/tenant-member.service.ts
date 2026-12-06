import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import { getFirebaseAdminAuth } from '../auth/firebase-admin.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { setActiveTenant } from '../common/services/user-active-tenant.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import {
  InviteTenantMemberDto,
  ListTenantMembersQueryDto,
  UpdateTenantMemberDto,
} from './dto/tenant-member.dto.js';
import {
  buildTenantClaims,
  isActiveTenantOutOfSync,
  resolveActiveMembership,
} from './tenant-member.claims.js';
import { resolveFirebaseUser } from './tenant-member.firebase.js';
import {
  findInviteUser,
  linkInviteUser,
  normalizeEmail,
} from './tenant-member.invite.js';
import { mapTenantMember } from './tenant-member.mapper.js';
import {
  invitationRoleLabel,
  TenantInvitationService,
  type InvitationDelivery,
} from './tenant-member.invitation.js';
import {
  invitationStatusOf,
  resolveInvitationStatuses,
} from './tenant-member.invitation-status.js';
import {
  buildTenantMemberListMeta,
  buildTenantMemberWhere,
  resolveTenantMemberPagination,
} from './tenant-member.queries.js';
import {
  membershipAuditActor,
  membershipAuditSnapshot,
  platformMembershipAuditActor,
  recordTenantMemberAudit,
} from './tenant-member.audit.js';
import {
  buildMembershipUpdateData,
  isSecuritySensitiveChange,
} from './tenant-member.update.js';
import type { AuditActorContext } from '../prisma/prisma-audit.extension.js';
import { advanceScopeEpoch } from '../auth/scope-epoch.js';
import { cleanupSavedViewsForRemovedMember } from '../saved-views/saved-views.cleanup.js';

interface MembershipChange {
  securitySensitive: boolean;
  deactivated: boolean;
  wasActiveTenant: boolean;
}

@Injectable()
export class TenantMemberService {
  constructor(
    private readonly systemPrisma: SystemPrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly dashboardRealtime: DashboardRealtimeService,
    private readonly prisma: PrismaService,
    private readonly invitations: TenantInvitationService,
  ) {}

  async findAll(query: ListTenantMembersQueryDto) {
    this.assertTenantAdminAccess();

    const tenantId = this.tenantContext.getRequiredTenantId();
    const { page, limit, skip } = resolveTenantMemberPagination(query);
    const where = buildTenantMemberWhere(tenantId, query);

    const [memberships, total] = await Promise.all([
      this.systemPrisma.tenantMember.findMany({
        where,
        include: { user: true },
        orderBy: [{ createdAt: 'asc' }],
        skip,
        take: limit,
      }),
      this.systemPrisma.tenantMember.count({ where }),
    ]);

    const statuses = await resolveInvitationStatuses(
      this.getFirebaseAuth(),
      memberships.map((membership) => membership.user.firebaseUid),
    );

    return {
      data: memberships.map((membership) =>
        mapTenantMember(
          membership,
          statuses.get(membership.user.firebaseUid ?? '') ?? null,
        ),
      ),
      meta: buildTenantMemberListMeta(total, page, limit),
    };
  }

  async invite(dto: InviteTenantMemberDto) {
    this.assertTenantAdminAccess();

    const tenantId = this.tenantContext.getRequiredTenantId();
    const actor = membershipAuditActor(
      this.tenantContext.getAuthenticatedUser(),
    );
    return this.inviteIntoTenant(
      tenantId,
      dto,
      actor,
      this.tenantContext.getAuthenticatedUser()?.email ?? null,
    );
  }

  /**
   * Platform onboarding: the caller (SUPER_ADMIN) is not a member of the
   * target tenant, so the tenant id is passed explicitly and the audit row is
   * written for that tenant. Callers must authorise the caller themselves.
   */
  async inviteIntoTenantAsPlatformAdmin(
    tenantId: string,
    dto: InviteTenantMemberDto,
    caller: AuthenticatedUser,
  ) {
    const actor = platformMembershipAuditActor(caller, tenantId);
    return this.inviteIntoTenant(tenantId, dto, actor, caller.email ?? null);
  }

  /** Sends the invitation again while the member has not signed in yet. */
  async resendInvite(id: string) {
    this.assertTenantAdminAccess();

    const tenantId = this.tenantContext.getRequiredTenantId();
    const membership = await this.findMembershipOrThrow(id, tenantId);
    const firebaseUid = membership.user.firebaseUid;
    const status = firebaseUid
      ? await this.readInvitationStatus(firebaseUid)
      : 'ACCEPTED';
    if (status !== 'INVITED') {
      throw new ConflictException({
        code: 'TENANT_MEMBER_INVITE_NOT_PENDING',
        message: 'The member has already signed in.',
      });
    }

    const delivery = await this.deliverInvitation({
      tenantId,
      userId: membership.user_id,
      email: membership.user.email,
      role: membership.role,
      inviterEmail: this.tenantContext.getAuthenticatedUser()?.email ?? null,
      idempotencyKey: `tenant-invite:${membership.id}:${randomUUID()}`,
    });
    return { ...mapTenantMember(membership, 'INVITED'), ...delivery };
  }

  private async readInvitationStatus(firebaseUid: string) {
    try {
      return invitationStatusOf(
        await this.getFirebaseAuth().getUser(firebaseUid),
      );
    } catch {
      throw new ServiceUnavailableException(
        'The sign-in status could not be read. Please try again.',
      );
    }
  }

  private async deliverInvitation(input: {
    tenantId: string;
    userId: string;
    email: string;
    role: string;
    inviterEmail: string | null;
    idempotencyKey: string;
  }): Promise<InvitationDelivery> {
    const tenant = await this.systemPrisma.tenant.findFirst({
      where: { id: input.tenantId },
      select: { name: true, default_locale: true },
    });
    const language = tenant?.default_locale ?? 'de';
    const delivery = await this.invitations.deliver(this.getFirebaseAuth(), {
      email: input.email,
      tenantName: tenant?.name ?? '',
      inviterLabel: input.inviterEmail ?? tenant?.name ?? '',
      roleLabel: invitationRoleLabel(input.role, language),
      language,
      idempotencyKey: input.idempotencyKey,
    });
    // The link sets the account's password. An account that also belongs to other tenants must not
    // hand that credential to this tenant's admin; they only get the e-mail.
    const otherTenants = await this.systemPrisma.tenantMember.count({
      where: { user_id: input.userId, tenant_id: { not: input.tenantId } },
    });
    return otherTenants === 0 ? delivery : { ...delivery, inviteLink: null };
  }

  private async inviteIntoTenant(
    tenantId: string,
    dto: InviteTenantMemberDto,
    actor: AuditActorContext,
    inviterEmail: string | null,
  ) {
    const normalizedEmail = normalizeEmail(dto.email);
    const firebaseUser = await resolveFirebaseUser(
      this.getFirebaseAuth(),
      normalizedEmail,
    );
    const resolvedEmail = normalizeEmail(firebaseUser.email ?? normalizedEmail);

    const existingUser = await findInviteUser(
      this.systemPrisma.user,
      firebaseUser.uid,
      resolvedEmail,
    );
    const userId = await linkInviteUser(this.systemPrisma.user, {
      tenantId,
      firebaseUid: firebaseUser.uid,
      email: resolvedEmail,
      existingUser,
    });

    const membership = await this.systemPrisma.$transaction(async (tx) => {
      const before = await tx.tenantMember.findFirst({
        where: { tenant_id: tenantId, user_id: userId },
        include: { user: true },
      });
      const row = await tx.tenantMember.upsert({
        where: {
          tenant_id_user_id: {
            tenant_id: tenantId,
            user_id: userId,
          },
        },
        update: {
          role: dto.role,
          is_active: true,
        },
        create: {
          tenant_id: tenantId,
          user_id: userId,
          role: dto.role,
          is_active: true,
        },
        include: { user: true },
      });
      await advanceScopeEpoch(tx, {
        kind: 'member',
        tenantId,
        userId,
      });
      const committed = await tx.tenantMember.findFirstOrThrow({
        where: { id: row.id, tenant_id: tenantId },
        include: { user: true },
      });
      await recordTenantMemberAudit(tx.auditLog, {
        actor,
        action: before ? 'UPDATE' : 'CREATE',
        entityId: committed.id,
        before: before ? membershipAuditSnapshot(before) : null,
        after: membershipAuditSnapshot(committed),
      });
      return committed;
    });

    await this.syncUserClaims(userId);
    this.dashboardRealtime.emitClaimsUpdated(firebaseUser.uid);

    const status = invitationStatusOf(firebaseUser);
    // A member who already signed in keeps their password: no invitation mail.
    const delivery: InvitationDelivery =
      status === 'INVITED'
        ? await this.deliverInvitation({
            tenantId,
            userId,
            email: resolvedEmail,
            role: dto.role,
            inviterEmail,
            idempotencyKey: `tenant-invite:${membership.id}:${randomUUID()}`,
          })
        : { inviteLink: null, emailSent: false };

    return { ...mapTenantMember(membership, status), ...delivery };
  }

  async update(id: string, dto: UpdateTenantMemberDto) {
    this.assertTenantAdminAccess();

    const tenantId = this.tenantContext.getRequiredTenantId();
    const existingMembership = await this.findMembershipOrThrow(id, tenantId);

    const actor = membershipAuditActor(
      this.tenantContext.getAuthenticatedUser(),
    );
    const updatedMembership = await this.systemPrisma.$transaction(
      async (tx) => {
        const row = await tx.tenantMember.update({
          where: { id, tenant_id: tenantId },
          data: buildMembershipUpdateData(dto),
          include: { user: true },
        });
        await advanceScopeEpoch(tx, {
          kind: 'member',
          tenantId,
          userId: row.user_id,
        });
        const committed = await tx.tenantMember.findFirstOrThrow({
          where: { id: row.id, tenant_id: tenantId },
          include: { user: true },
        });
        await recordTenantMemberAudit(tx.auditLog, {
          actor,
          action: 'UPDATE',
          entityId: committed.id,
          before: membershipAuditSnapshot(existingMembership),
          after: membershipAuditSnapshot(committed),
        });
        return committed;
      },
    );

    const securitySensitive = isSecuritySensitiveChange(
      existingMembership.role,
      dto,
    );

    await this.syncUserClaims(updatedMembership.user_id);

    const updatedUser = await this.systemPrisma.user.findFirst({
      where: { id: updatedMembership.user_id },
      select: { firebaseUid: true },
    });

    await this.publishMembershipChange(updatedUser?.firebaseUid, {
      securitySensitive,
      deactivated: dto.isActive === false,
      wasActiveTenant:
        existingMembership.tenant_id ===
        existingMembership.user.active_tenant_id,
    });

    return mapTenantMember(updatedMembership);
  }

  async remove(id: string): Promise<void> {
    this.assertTenantAdminAccess();

    const tenantId = this.tenantContext.getRequiredTenantId();
    const existingMembership = await this.findMembershipOrThrow(id, tenantId);

    await this.prisma.$transaction(async (tx) => {
      await tx.tenantMember.delete({
        where: { id },
      });
      await cleanupSavedViewsForRemovedMember(
        tx,
        tenantId,
        existingMembership.user_id,
      );
      await advanceScopeEpoch(tx, {
        kind: 'member',
        tenantId,
        userId: existingMembership.user_id,
      });
    });

    await this.syncUserClaims(existingMembership.user_id);

    await this.publishMembershipChange(existingMembership.user.firebaseUid, {
      securitySensitive: true,
      deactivated: true,
      wasActiveTenant:
        existingMembership.tenant_id ===
        existingMembership.user.active_tenant_id,
    });
  }

  protected getFirebaseAuth() {
    return getFirebaseAdminAuth();
  }

  private async syncUserClaims(userId: string): Promise<void> {
    const user = await this.systemPrisma.user.findFirst({
      where: { id: userId },
      include: {
        platformAdmin: true,
        memberships: {
          where: {
            is_active: true,
            tenant: { is_active: true },
          },
          orderBy: [{ createdAt: 'asc' }],
        },
      },
    });

    if (!user || !user.firebaseUid) {
      throw new BadRequestException(
        `Unable to project claims for user ${userId}.`,
      );
    }

    const activeMembership = resolveActiveMembership(user);

    if (isActiveTenantOutOfSync(user.active_tenant_id, activeMembership)) {
      // Ruling 11: the shared helper atomically nulls active_site_id so the
      // composite FK (active_tenant_id, active_site_id) is never violated.
      await setActiveTenant(
        this.systemPrisma.user,
        user.id,
        activeMembership?.tenant_id ?? null,
      );
    }

    const firebaseAuth = this.getFirebaseAuth();
    const firebaseUser = await firebaseAuth.getUser(user.firebaseUid);
    const nextClaims = buildTenantClaims(
      firebaseUser.customClaims,
      activeMembership,
      user.platformAdmin,
    );

    await firebaseAuth.setCustomUserClaims(user.firebaseUid, nextClaims);
  }

  private async publishMembershipChange(
    firebaseUid: string | null | undefined,
    change: MembershipChange,
  ): Promise<void> {
    if (!firebaseUid) {
      return;
    }

    if (change.securitySensitive) {
      await this.getFirebaseAuth().revokeRefreshTokens(firebaseUid);
    }

    this.dashboardRealtime.emitClaimsUpdated(firebaseUid);

    if (!change.deactivated) {
      return;
    }

    // Ruling 10: `TenantMember.is_active = false` is the same class of event as
    // a site-membership revoke — emit `site:access_scope_updated`. When the
    // deactivated membership was the user's active tenant, syncUserClaims
    // already ran the shared tenant-change helper (nulling `active_site_id` in
    // the same write); emit `site:context_updated` ({ siteId: null }) so every
    // socket leaves the tenant's site room.
    this.dashboardRealtime.emitSiteAccessScopeUpdated(firebaseUid);
    if (change.wasActiveTenant) {
      this.dashboardRealtime.emitSiteContextUpdated(firebaseUid, null);
    }
  }

  private async findMembershipOrThrow(id: string, tenantId: string) {
    const existingMembership = await this.systemPrisma.tenantMember.findFirst({
      where: {
        id,
        tenant_id: tenantId,
      },
      include: { user: true },
    });

    if (!existingMembership) {
      throw new BadRequestException(`Tenant member ${id} not found.`);
    }

    return existingMembership;
  }

  private assertTenantAdminAccess(): void {
    const user = this.tenantContext.getAuthenticatedUser();

    if (!user || (user.role !== 'ADMIN' && user.role !== 'OWNER')) {
      throw new ForbiddenException('Tenant admin access is required.');
    }
  }
}
