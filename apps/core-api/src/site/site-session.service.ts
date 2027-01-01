import {
  ForbiddenException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SetActiveSiteDto } from './dto/site.dto.js';
import { withLastSiteId } from './site-restore.js';
import { resolveSiteContextUser } from './site-session.user.js';
import {
  MEMBER_ROLE_SELECT,
  memberRoleWhere,
  primaryRoleOf,
  type MemberRoleState,
} from '../permissions/member-roles.js';

type SetupContactRow = MemberRoleState & {
  user: { firstName: string | null; lastName: string | null };
};

/** Owners first; admins only when no owner has a name. */
function setupContactNames(members: SetupContactRow[]): string[] {
  const namesOf = (role: string) =>
    members
      .filter((member) => primaryRoleOf(member) === role)
      .map((member) =>
        [member.user.firstName, member.user.lastName]
          .filter(Boolean)
          .join(' ')
          .trim(),
      )
      .filter((name) => name.length > 0);
  const owners = namesOf('OWNER');
  return (owners.length > 0 ? owners : namesOf('ADMIN')).slice(0, 2);
}

export class SiteSessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly dashboardRealtime: DashboardRealtimeService,
  ) {}

  async listMySites() {
    const tenantId = await this.tenantContext.getTenantId();
    const user = await this.requireSiteContextUser(tenantId);

    const memberships = await this.prisma.siteMembership.findMany({
      where: {
        tenant_id: tenantId,
        user_id: user.id,
        is_active: true,
        site: { is_active: true },
        tenantMember: { is_active: true },
      },
      include: {
        site: {
          select: {
            id: true,
            code: true,
            name: true,
            legal_entity_id: true,
            legal_entity: { select: { name: true } },
          },
        },
      },
      orderBy: [{ site: { code: 'asc' } }],
    });

    return memberships.map((membership) => ({
      id: membership.site.id,
      code: membership.site.code,
      name: membership.site.name,
      legalEntityId: membership.site.legal_entity_id,
      legalEntityName: membership.site.legal_entity?.name,
    }));
  }

  async getSiteSetup() {
    const tenantId = await this.tenantContext.getTenantId();
    await this.requireSiteContextUser(tenantId);

    const [site, legalEntity, admins] = await Promise.all([
      this.prisma.site.findFirst({
        where: { tenant_id: tenantId, is_active: true },
        select: { id: true },
      }),
      this.prisma.legalEntity.findFirst({
        where: { tenant_id: tenantId, is_active: true },
        select: { id: true },
      }),
      this.prisma.tenantMember.findMany({
        where: {
          tenant_id: tenantId,
          is_active: true,
          ...memberRoleWhere(['OWNER', 'ADMIN']),
        },
        select: {
          ...MEMBER_ROLE_SELECT,
          user: { select: { firstName: true, lastName: true } },
        },
        orderBy: [{ createdAt: 'asc' }],
      }),
    ]);

    return {
      hasSite: Boolean(site),
      hasLegalEntity: Boolean(legalEntity),
      contacts: setupContactNames(admins),
    };
  }

  async setActiveSite(dto: SetActiveSiteDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const user = await this.requireSiteContextUser(tenantId);

    if (dto.siteId === null) {
      // AUT-979: a cleared site is no longer the tenant's last site (the only-site rule may still pick it).
      const current = await this.prisma.user.findUnique({
        where: { id: user.id },
        select: { last_site_by_tenant: true },
      });
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          active_site_id: null,
          last_site_by_tenant: withLastSiteId(
            current?.last_site_by_tenant,
            tenantId,
            null,
          ),
        },
      });
      this.dashboardRealtime.emitSiteContextUpdated(
        user.firebaseUid,
        null,
        tenantId,
      );
      return { activeSiteId: null };
    }

    const targetSiteId = dto.siteId;
    await this.prisma.$transaction(async (tx) => {
      const site = await tx.site.findFirst({
        where: { id: targetSiteId, tenant_id: tenantId, is_active: true },
        select: { id: true },
      });
      if (!site) {
        throw new UnprocessableEntityException(
          'The requested site is not active in this tenant.',
        );
      }

      const tenantMember = await tx.tenantMember.findFirst({
        where: { tenant_id: tenantId, user_id: user.id, is_active: true },
        select: { id: true },
      });
      if (!tenantMember) {
        throw new UnprocessableEntityException(
          'An active tenant membership is required.',
        );
      }

      const siteMembership = await tx.siteMembership.findFirst({
        where: {
          tenant_id: tenantId,
          user_id: user.id,
          site_id: targetSiteId,
          is_active: true,
        },
        select: { id: true },
      });
      if (!siteMembership) {
        throw new UnprocessableEntityException(
          'An active site membership on the requested site is required.',
        );
      }

      // AUT-979: a later tenant switch back to this tenant restores this site.
      const current = await tx.user.findUnique({
        where: { id: user.id },
        select: { last_site_by_tenant: true },
      });
      await tx.user.update({
        where: { id: user.id },
        data: {
          active_site_id: targetSiteId,
          last_site_by_tenant: withLastSiteId(
            current?.last_site_by_tenant,
            tenantId,
            targetSiteId,
          ),
        },
      });
    });

    this.dashboardRealtime.emitSiteContextUpdated(
      user.firebaseUid,
      targetSiteId,
      tenantId,
    );
    return { activeSiteId: targetSiteId };
  }

  private async requireSiteContextUser(tenantId: string) {
    const authUser = this.tenantContext.getAuthenticatedUser();
    const user = await resolveSiteContextUser(
      this.prisma,
      tenantId,
      authUser?.userId,
    );
    if (!user) {
      throw new ForbiddenException('Active tenant membership is required.');
    }
    return user;
  }
}
