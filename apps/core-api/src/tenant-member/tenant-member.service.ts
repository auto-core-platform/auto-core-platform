import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import { getFirebaseAdminAuth } from '../auth/firebase-admin.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { setActiveTenant } from '../common/services/user-active-tenant.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { callerHoldsPermission } from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import type { SystemPrismaTransactionClient } from '../prisma/system-prisma.types.js';
import {
  InviteTenantMemberDto,
  ListTenantMembersQueryDto,
  TenantMemberSitesDto,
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
import {
  assignInviteSites,
  replaceMemberSites,
} from './tenant-member.sites.js';
import { assertSiteRemovalAllowed } from '../site/site-removal.guard.js';
import { assignedRolesOf, mapTenantMember } from './tenant-member.mapper.js';
import {
  invitationRoleLabel,
  TenantInvitationService,
  type InvitationContext,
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
  assertMembershipChangeAllowed,
  assertNotAlreadyMember,
  assertOwnerGrantAllowed,
  type MembershipChangeRequest,
  type TenantMemberCaller,
} from './tenant-member.guards.js';
import {
  buildMembershipUpdateData,
  isSecuritySensitiveChange,
} from './tenant-member.update.js';
import type { Prisma } from '@prisma/client';
import type { AuditActorContext } from '../prisma/prisma-audit.extension.js';
import { advanceScopeEpoch } from '../auth/scope-epoch.js';
import {
  readMemberRoles,
  recordMemberRolesAudit,
} from '../tenant-role/member-roles.read.js';
import { acquireTenantAuthorizationLock } from '../permissions/authorization-lock.js';
import { syncMemberShadowFromLegacy } from '../permissions/shadow-roles.js';
import {
  MEMBER_ROLE_SELECT,
  memberRoleWhere,
  heldRolesOf,
  primaryRoleOf,
  type MemberRoleState,
} from '../permissions/member-roles.js';
import type { LegacyRole } from '../permissions/operation-types.js';
import { cleanupSavedViewsForRemovedMember } from '../saved-views/saved-views.cleanup.js';
import { withIdTieBreak } from '../common/utils/stable-order-by.js';

type MembershipGuardClient = Pick<
  Prisma.TransactionClient,
  'tenant' | 'tenantMember'
>;

type GuardedMembership = MemberRoleState & {
  id: string;
  user_id: string;
  is_active: boolean;
  user: { firebaseUid: string | null };
};

/**
 * Serializes role/status changes of one tenant's members: concurrent changes
 * wait on the tenant row, so the last-admin/last-owner counts that follow see
 * every committed change (two admins cannot demote each other at once).
 */
async function lockTenantMemberChanges(
  tx: MembershipGuardClient,
  tenantId: string,
): Promise<void> {
  await tx.tenant.updateMany({
    where: { id: tenantId },
    data: { updated_at: new Date() },
  });
}

async function readMembershipOrThrow(
  client: Pick<Prisma.TransactionClient, 'tenantMember'>,
  id: string,
  tenantId: string,
) {
  const membership = await client.tenantMember.findFirst({
    where: { id, tenant_id: tenantId },
    include: {
      user: true,
      roleAssignments: MEMBER_ROLE_SELECT.roleAssignments,
    },
  });
  if (!membership) {
    throw new BadRequestException(`Tenant member ${id} not found.`);
  }
  return membership;
}

function replacesRoles(dto: UpdateTenantMemberDto): boolean {
  return dto.role !== undefined && dto.replaceRoles === true;
}

/** A grant also counts for a system role held for single sites only, as in the role-set save (AUT-871). */
async function grantingRoles(
  tx: SystemPrismaTransactionClient,
  tenantId: string,
  membership: MemberRoleState & { id: string },
  dto: UpdateTenantMemberDto,
): Promise<LegacyRole[]> {
  const held = heldRolesOf(membership);
  const grants = dto.canCollectPayment ?? dto.canApproveDunning;
  if (grants === undefined) return held;
  const { assignments } = await readMemberRoles(tx, tenantId, membership.id);
  return [
    ...held,
    ...assignments.flatMap((a) => (a.systemKey ? [a.systemKey] : [])),
  ] as LegacyRole[];
}

interface MembershipChange {
  securitySensitive: boolean;
  deactivated: boolean;
  wasActiveTenant: boolean;
  tenantId: string;
}

@Injectable()
export class TenantMemberService {
  constructor(
    private readonly systemPrisma: SystemPrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly dashboardRealtime: DashboardRealtimeService,
    private readonly prisma: PrismaService,
    private readonly invitations: TenantInvitationService,
    @Optional() private readonly permissionResolver?: PermissionResolver,
  ) {}

  async findAll(query: ListTenantMembersQueryDto) {
    await this.assertMemberListAccess();

    const tenantId = this.tenantContext.getRequiredTenantId();
    const { page, limit, skip } = resolveTenantMemberPagination(query);
    const where = buildTenantMemberWhere(tenantId, query);

    const [memberships, total] = await Promise.all([
      this.systemPrisma.tenantMember.findMany({
        where,
        include: {
          user: true,
          roleAssignments: {
            where: { tenant_id: tenantId },
            orderBy: [{ role: { name: 'asc' } }, { role_id: 'asc' }],
            select: {
              role: { select: { id: true, name: true, system_key: true } },
            },
          },
        },
        orderBy: withIdTieBreak([{ createdAt: 'asc' }]),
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
      data: memberships.map((membership) => ({
        ...mapTenantMember(
          membership,
          statuses.get(membership.user.firebaseUid ?? '') ?? null,
        ),
        assignedRoles: assignedRolesOf(membership.roleAssignments),
      })),
      meta: buildTenantMemberListMeta(total, page, limit),
    };
  }

  async invite(dto: InviteTenantMemberDto) {
    this.assertTenantAdminAccess();

    const tenantId = this.tenantContext.getRequiredTenantId();
    const caller = this.getCaller();
    assertOwnerGrantAllowed(caller, dto.role);
    await this.assertInviteeIsNew(tenantId, dto.email, true);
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
    await this.assertInviteeIsNew(tenantId, dto.email, false);
    const actor = platformMembershipAuditActor(caller, tenantId);
    const inviterEmail = caller.email ?? null;
    const result = await this.inviteIntoTenant(
      tenantId,
      dto,
      actor,
      inviterEmail,
    );
    if (result.invitationStatus !== 'ACCEPTED') return result;
    // AUT-3223: no invitation link for an existing account, so tell the person where they now have access.
    const context = await this.buildInvitationContext({
      tenantId,
      email: result.email,
      role: result.role,
      inviterEmail,
      idempotencyKey: `tenant-access:${result.id}:${randomUUID()}`,
    });
    return {
      ...result,
      emailSent: await this.invitations.notifyExistingAccount(context),
    };
  }

  /** Platform resend of an open invitation; the role stays as it is. Callers must authorise the caller. */
  async resendInviteAsPlatformAdmin(
    tenantId: string,
    id: string,
    caller: AuthenticatedUser,
  ) {
    return this.resendInvitation(tenantId, id, caller.email ?? null);
  }

  /** Sign-in status per Firebase uid, for member lists outside this service. */
  resolveMemberInvitationStatuses(firebaseUids: ReadonlyArray<string | null>) {
    return resolveInvitationStatuses(this.getFirebaseAuth(), firebaseUids);
  }

  /** Sends the invitation again while the member has not signed in yet. */
  async resendInvite(id: string) {
    this.assertTenantAdminAccess();

    return this.resendInvitation(
      this.tenantContext.getRequiredTenantId(),
      id,
      this.tenantContext.getAuthenticatedUser()?.email ?? null,
    );
  }

  /**
   * Platform support (AUT-3222): the explicit, confirmed reactivation of a deactivated member.
   * Never changes the role. Callers must authorise the caller themselves.
   */
  async reactivateAsPlatformAdmin(
    tenantId: string,
    id: string,
    caller: AuthenticatedUser,
  ) {
    await this.findMembershipOrThrow(id, tenantId);
    const actor = platformMembershipAuditActor(caller, tenantId);
    const pending = await this.systemPrisma.$transaction((tx) =>
      // Reactivating only adds access, so the platform acts with owner authority.
      this.applyUpdateInTx(tx, tenantId, id, { isActive: true }, actor, {
        userId: caller.userId,
        role: 'OWNER',
      }),
    );
    await this.afterUpdateCommit(pending);
    return mapTenantMember(pending.updatedMembership);
  }

  private async resendInvitation(
    tenantId: string,
    id: string,
    inviterEmail: string | null,
  ) {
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
      role: primaryRoleOf(membership) ?? 'TECH',
      inviterEmail,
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

  private async buildInvitationContext(input: {
    tenantId: string;
    email: string;
    role: string;
    inviterEmail: string | null;
    idempotencyKey: string;
  }): Promise<InvitationContext> {
    const tenant = await this.systemPrisma.tenant.findFirst({
      where: { id: input.tenantId },
      select: { name: true, default_locale: true },
    });
    const language = tenant?.default_locale ?? 'de';
    return {
      email: input.email,
      tenantName: tenant?.name ?? '',
      inviterLabel: input.inviterEmail ?? tenant?.name ?? '',
      roleLabel: invitationRoleLabel(input.role, language),
      language,
      idempotencyKey: input.idempotencyKey,
    };
  }

  private async deliverInvitation(input: {
    tenantId: string;
    userId: string;
    email: string;
    role: string;
    inviterEmail: string | null;
    idempotencyKey: string;
  }): Promise<InvitationDelivery> {
    const delivery = await this.invitations.deliver(
      this.getFirebaseAuth(),
      await this.buildInvitationContext(input),
    );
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
      await acquireTenantAuthorizationLock(tx, tenantId);
      // Checked again under the lock: the early check is by email and can race.
      assertNotAlreadyMember(
        await tx.tenantMember.findFirst({
          where: { tenant_id: tenantId, user_id: userId },
        }),
      );
      const row = await tx.tenantMember.upsert({
        where: {
          tenant_id_user_id: {
            tenant_id: tenantId,
            user_id: userId,
          },
        },
        update: {},
        create: {
          tenant_id: tenantId,
          user_id: userId,
          role: dto.role,
          is_active: true,
        },
        include: { user: true },
      });
      if (dto.siteIds?.length) {
        await assignInviteSites(tx, { tenantId, userId, siteIds: dto.siteIds });
      }
      await advanceScopeEpoch(tx, {
        kind: 'member',
        tenantId,
        userId,
      });
      await syncMemberShadowFromLegacy(tx, {
        tenantId,
        userId,
        activationChanged: true,
      });
      const committed = await tx.tenantMember.findFirstOrThrow({
        where: { id: row.id, tenant_id: tenantId },
        include: { user: true },
      });
      await recordTenantMemberAudit(tx.auditLog, {
        actor,
        action: 'CREATE',
        entityId: committed.id,
        before: null,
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

  async getSites(id: string): Promise<TenantMemberSitesDto> {
    this.assertTenantAdminAccess();

    const tenantId = this.tenantContext.getRequiredTenantId();
    const membership = await this.findMembershipOrThrow(id, tenantId);
    const rows = await this.systemPrisma.siteMembership.findMany({
      where: { tenant_id: tenantId, user_id: membership.user_id },
      select: { site_id: true },
      orderBy: { createdAt: 'asc' },
    });
    return { siteIds: rows.map((row) => row.site_id) };
  }

  /** Replaces the member's site memberships in one transaction (add and remove from the member side). */
  async setSites(
    id: string,
    dto: TenantMemberSitesDto,
  ): Promise<TenantMemberSitesDto> {
    this.assertTenantAdminAccess();

    const tenantId = this.tenantContext.getRequiredTenantId();
    const membership = await this.findMembershipOrThrow(id, tenantId);
    const userId = membership.user_id;
    if (!membership.is_active && dto.siteIds.length > 0) {
      throw new UnprocessableEntityException(
        'Cannot grant a site membership to an inactive TenantMember.',
      );
    }

    const result = await this.systemPrisma.$transaction(async (tx) => {
      await acquireTenantAuthorizationLock(tx, tenantId);
      const outcome = await replaceMemberSites(tx, {
        tenantId,
        userId,
        siteIds: dto.siteIds,
        beforeRemove: (removedSiteIds) =>
          assertSiteRemovalAllowed(tx, {
            tenantId,
            userId,
            caller: this.getCaller(),
            removedSiteIds,
          }),
      });
      if (outcome.changed) {
        await advanceScopeEpoch(tx, { kind: 'member', tenantId, userId });
      }
      return outcome;
    });

    const firebaseUid = membership.user.firebaseUid;
    if (result.changed && firebaseUid) {
      this.dashboardRealtime.emitSiteAccessScopeUpdated(firebaseUid);
    }
    return { siteIds: [...new Set(dto.siteIds)] };
  }

  async update(id: string, dto: UpdateTenantMemberDto) {
    this.assertTenantAdminAccess();

    const tenantId = this.tenantContext.getRequiredTenantId();
    await this.findMembershipOrThrow(id, tenantId);

    const actor = membershipAuditActor(
      this.tenantContext.getAuthenticatedUser(),
    );
    const pending = await this.systemPrisma.$transaction((tx) =>
      this.applyUpdateInTx(tx, tenantId, id, dto, actor),
    );
    await this.afterUpdateCommit(pending);
    return mapTenantMember(pending.updatedMembership);
  }

  private async applyUpdateInTx(
    tx: SystemPrismaTransactionClient,
    tenantId: string,
    id: string,
    dto: UpdateTenantMemberDto,
    actor: AuditActorContext,
    caller: TenantMemberCaller = this.getCaller(),
  ) {
    await acquireTenantAuthorizationLock(tx, tenantId);
    await lockTenantMemberChanges(tx, tenantId);
    const existingMembership = await readMembershipOrThrow(tx, id, tenantId);
    await this.assertChangeAllowed(
      tx,
      tenantId,
      existingMembership,
      {
        role: dto.role,
        isActive: dto.isActive,
        replacesRoles: replacesRoles(dto),
      },
      caller,
    );
    // The role the member holds by flags and assignments, not the stored column (AUT-869).
    const currentRole = primaryRoleOf(existingMembership);
    // Without a new role the assignments stay: they may hold custom and further system roles (AUT-870).
    // A member without a system role is shown with the stored role: sending that back is no change either.
    const keepRoles =
      dto.role === undefined ||
      (!replacesRoles(dto) &&
        dto.role === (currentRole ?? existingMembership.role));
    const rolesBefore = keepRoles
      ? undefined
      : await readMemberRoles(tx, tenantId, id);
    const row = await tx.tenantMember.update({
      where: { id, tenant_id: tenantId },
      data: buildMembershipUpdateData(
        dto,
        currentRole ?? 'TECH',
        await grantingRoles(tx, tenantId, existingMembership, dto),
      ),
      include: { user: true },
    });
    await advanceScopeEpoch(tx, {
      kind: 'member',
      tenantId,
      userId: row.user_id,
    });
    await syncMemberShadowFromLegacy(tx, {
      tenantId,
      userId: row.user_id,
      activationChanged: row.is_active !== existingMembership.is_active,
      keepRoles,
    });
    if (rolesBefore) {
      await recordMemberRolesAudit(
        tx,
        actor.user,
        rolesBefore,
        await readMemberRoles(tx, tenantId, id),
      );
    }
    const updatedMembership = await tx.tenantMember.findFirstOrThrow({
      where: { id: row.id, tenant_id: tenantId },
      include: { user: true },
    });
    await recordTenantMemberAudit(tx.auditLog, {
      actor,
      action: 'UPDATE',
      entityId: updatedMembership.id,
      before: membershipAuditSnapshot(existingMembership),
      after: membershipAuditSnapshot(updatedMembership),
    });
    return {
      existingMembership,
      updatedMembership,
      securitySensitive:
        replacesRoles(dto) || isSecuritySensitiveChange(currentRole, dto),
      deactivated: dto.isActive === false,
    };
  }

  private async afterUpdateCommit(pending: {
    existingMembership: {
      tenant_id: string;
      user: { active_tenant_id: string | null };
    };
    updatedMembership: { user_id: string };
    securitySensitive: boolean;
    deactivated: boolean;
  }): Promise<void> {
    await this.syncUserClaims(pending.updatedMembership.user_id);

    const updatedUser = await this.systemPrisma.user.findFirst({
      where: { id: pending.updatedMembership.user_id },
      select: { firebaseUid: true },
    });

    await this.publishMembershipChange(updatedUser?.firebaseUid, {
      securitySensitive: pending.securitySensitive,
      deactivated: pending.deactivated,
      wasActiveTenant:
        pending.existingMembership.tenant_id ===
        pending.existingMembership.user.active_tenant_id,
      tenantId: pending.existingMembership.tenant_id,
    });
  }

  /**
   * Activates or deactivates a tenant membership by userId (for employee lifecycle sync).
   * Enforces the same tenant-admin, self-lockout, owner-only, and last-admin guards as PATCH.
   * When `tx` is provided, runs inside the caller's transaction and returns a post-commit hook
   * for Firebase claim sync and refresh-token revocation so nothing is published on rollback.
   */
  async setActiveByUserId(
    tenantId: string,
    userId: string,
    isActive: boolean,
    tx?: Prisma.TransactionClient,
  ): Promise<(() => Promise<void>) | undefined> {
    this.assertTenantAdminAccess();

    const db = tx ?? this.systemPrisma;
    const membership = await db.tenantMember.findFirst({
      where: { tenant_id: tenantId, user_id: userId },
      select: { id: true, is_active: true },
    });
    if (!membership || membership.is_active === isActive) {
      return undefined;
    }

    if (tx) {
      const actor = membershipAuditActor(
        this.tenantContext.getAuthenticatedUser(),
      );
      const pending = await this.applyUpdateInTx(
        tx,
        tenantId,
        membership.id,
        { isActive },
        actor,
      );
      return () => this.afterUpdateCommit(pending);
    }

    await this.update(membership.id, { isActive });
    return undefined;
  }

  async remove(id: string): Promise<void> {
    this.assertTenantAdminAccess();

    const tenantId = this.tenantContext.getRequiredTenantId();
    const existingMembership = await this.findMembershipOrThrow(id, tenantId);

    await this.prisma.$transaction(async (tx) => {
      await acquireTenantAuthorizationLock(tx, tenantId);
      await lockTenantMemberChanges(tx, tenantId);
      const current = await readMembershipOrThrow(tx, id, tenantId);
      await this.assertChangeAllowed(tx, tenantId, current, { remove: true });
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
      tenantId: existingMembership.tenant_id,
    });
  }

  private getCaller() {
    const user = this.tenantContext.getAuthenticatedUser();
    return { userId: user?.userId ?? '', role: user?.role ?? '' };
  }

  /** Call after `lockTenantMemberChanges` in the same transaction as the write. */
  private async assertChangeAllowed(
    client: MembershipGuardClient,
    tenantId: string,
    membership: GuardedMembership,
    change: MembershipChangeRequest,
    caller: TenantMemberCaller = this.getCaller(),
  ): Promise<void> {
    const countOthers = (roles: LegacyRole[]) => () =>
      client.tenantMember.count({
        where: {
          tenant_id: tenantId,
          is_active: true,
          ...memberRoleWhere(roles),
          id: { not: membership.id },
        },
      });
    await assertMembershipChangeAllowed(
      caller,
      {
        // The caller is identified by Firebase UID, so compare the member's Firebase UID.
        userId: membership.user.firebaseUid ?? `user:${membership.user_id}`,
        role: primaryRoleOf(membership),
        isActive: membership.is_active,
      },
      change,
      {
        owners: countOthers(['OWNER']),
        privileged: countOthers(['OWNER', 'ADMIN']),
      },
    );
  }

  /**
   * Early check before Firebase or the user row is touched. `pendingHint` keeps the team dialog's
   * "resend" answer (AUT-2604) for an open invitation of an active member.
   */
  private async assertInviteeIsNew(
    tenantId: string,
    email: string,
    pendingHint: boolean,
  ): Promise<void> {
    const existing = await this.systemPrisma.tenantMember.findFirst({
      where: {
        tenant_id: tenantId,
        user: { email: normalizeEmail(email) },
      },
      include: { user: true },
    });
    if (pendingHint && existing?.is_active) {
      await this.assertNoPendingInvitation(existing);
    }
    assertNotAlreadyMember(existing);
  }

  /**
   * AUT-2604: only a member of the caller's own tenant (looked up by tenant id above) can trigger the
   * hint, so other tenants' accounts and invitations stay indistinguishable. The role is never rewritten
   * through an open invitation; "resend" is the action.
   */
  private async assertNoPendingInvitation(existing: {
    id: string;
    user: { firebaseUid: string | null };
  }): Promise<void> {
    const firebaseUid = existing.user.firebaseUid;
    if (!firebaseUid) return;
    if ((await this.readInvitationStatus(firebaseUid)) !== 'INVITED') return;
    throw new ConflictException({
      code: 'INVITATION_PENDING',
      message: 'The invitation is still open. Use "Resend" instead.',
      memberId: existing.id,
    });
  }

  protected getFirebaseAuth() {
    return getFirebaseAdminAuth();
  }

  /** Also called after a role-set change (`tenant-role`). */
  async syncUserClaims(userId: string): Promise<void> {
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
          include: { roleAssignments: MEMBER_ROLE_SELECT.roleAssignments },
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
      this.dashboardRealtime.emitSiteContextUpdated(
        firebaseUid,
        null,
        change.tenantId,
      );
    }
  }

  private findMembershipOrThrow(id: string, tenantId: string) {
    return readMembershipOrThrow(this.systemPrisma, id, tenantId);
  }

  private async assertMemberListAccess(): Promise<void> {
    if (
      !(await callerHoldsPermission(
        this.tenantContext,
        this.permissionResolver,
        'employee.update',
      ))
    ) {
      throw new ForbiddenException(
        'Permission employee.update is required to list tenant members.',
      );
    }
  }

  private assertTenantAdminAccess(): void {
    const user = this.tenantContext.getAuthenticatedUser();

    if (!user || (user.role !== 'ADMIN' && user.role !== 'OWNER')) {
      throw new ForbiddenException('Tenant admin access is required.');
    }
  }
}
