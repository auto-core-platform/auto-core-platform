import { Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateSiteMembershipDto } from './dto/site.dto.js';
import { assertSiteInTenant, assertTenantAdmin } from './site.authorization.js';
import { validateSiteMembershipCreateInput } from './site.validator.js';
import { advanceScopeEpoch } from '../auth/scope-epoch.js';
import { acquireTenantAuthorizationLock } from '../permissions/authorization-lock.js';
import { assertSiteRemovalAllowed } from './site-removal.guard.js';

@Injectable()
export class SiteMembershipService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly dashboardRealtime: DashboardRealtimeService,
  ) {}

  async listSiteMemberships(siteId: string) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    await assertSiteInTenant(this.prisma, tenantId, siteId);

    return this.prisma.siteMembership.findMany({
      where: { tenant_id: tenantId, site_id: siteId },
      include: {
        user: {
          select: { id: true, email: true, firstName: true, lastName: true },
        },
        tenantMember: { select: { role: true, is_active: true } },
      },
    });
  }

  async addSiteMembership(siteId: string, dto: CreateSiteMembershipDto) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    await assertSiteInTenant(this.prisma, tenantId, siteId);

    // POST /api/sites/:id/memberships → 422 unless an active TenantMember
    // exists for that (tenant_id, user_id). The composite FK backs this up.
    const member = await this.prisma.tenantMember.findFirst({
      where: { tenant_id: tenantId, user_id: dto.userId },
      select: { id: true, is_active: true },
    });

    const existing = await this.prisma.siteMembership.findFirst({
      where: { tenant_id: tenantId, user_id: dto.userId, site_id: siteId },
      select: { id: true },
    });

    validateSiteMembershipCreateInput(member, existing);

    const membership = await this.prisma.$transaction(async (tx) => {
      const row = await tx.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: dto.userId,
          site_id: siteId,
          is_active: true,
        },
      });
      await advanceScopeEpoch(tx, {
        kind: 'member',
        tenantId,
        userId: dto.userId,
      });
      return row;
    });
    const user = await this.prisma.user.findFirst({
      where: { id: dto.userId },
      select: { firebaseUid: true },
    });
    if (user?.firebaseUid) {
      this.dashboardRealtime.emitSiteAccessScopeUpdated(user.firebaseUid);
    }
    return membership;
  }

  async removeSiteMembership(siteId: string, userId: string) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    await assertSiteInTenant(this.prisma, tenantId, siteId);

    const membership = await this.prisma.siteMembership.findFirst({
      where: { tenant_id: tenantId, site_id: siteId, user_id: userId },
    });
    if (!membership) {
      throw new NotFoundException('Site membership not found');
    }

    const caller = this.tenantContext.getAuthenticatedUser();
    const user = await this.prisma.$transaction(async (tx) => {
      await acquireTenantAuthorizationLock(tx, tenantId);
      await assertSiteRemovalAllowed(tx, {
        tenantId,
        userId,
        caller: { userId: caller?.userId ?? '', role: caller?.role ?? '' },
        removedSiteIds: [siteId],
      });
      await tx.siteMembership.delete({ where: { id: membership.id } });
      await advanceScopeEpoch(tx, {
        kind: 'member',
        tenantId,
        userId,
      });
      // Ruling 10: removing a membership that matches User.active_site_id
      // clears active_site_id atomically (null).
      await tx.user.updateMany({
        where: { active_site_id: siteId, id: userId },
        data: { active_site_id: null },
      });
      return tx.user.findFirst({
        where: { id: userId },
        select: { firebaseUid: true, active_site_id: true },
      });
    });

    if (user?.firebaseUid) {
      this.dashboardRealtime.emitSiteAccessScopeUpdated(user.firebaseUid);
      if (user.active_site_id === null) {
        this.dashboardRealtime.emitSiteContextUpdated(
          user.firebaseUid,
          null,
          tenantId,
        );
      }
    }

    return { deleted: true };
  }
}
