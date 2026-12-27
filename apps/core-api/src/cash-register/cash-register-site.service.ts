import { Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  hasActiveSiteMembership,
  resolveCurrentUser,
} from '../site/site.authorization.js';

/** Which site and register the signed-in member may reach (AUT-4488, AUT-4575). */
@Injectable()
export class CashRegisterSiteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /** A site of another tenant, or one the member does not work at, is not found. */
  async loadSite(siteId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const site = await this.prisma.site.findFirst({
      where: { id: siteId, tenant_id: tenantId },
      select: {
        id: true,
        is_active: true,
        legal_entity_id: true,
        legal_entity: {
          select: {
            country_iso: true,
            rksv_mode: true,
            private_owner: true,
          },
        },
      },
    });
    if (!site || !(await this.worksAt(tenantId, siteId))) {
      throw new NotFoundException('Site not found');
    }
    return { tenantId, site };
  }

  async loadRegister(siteId: string, registerId: string) {
    const { tenantId, site } = await this.loadSite(siteId);
    const register = await this.prisma.cashRegister.findFirst({
      where: { id: registerId, tenant_id: tenantId, site_id: siteId },
      select: { id: true, country: true, users: { select: { user_id: true } } },
    });
    if (!register) {
      throw new NotFoundException('Cash register not found');
    }
    return { tenantId, site, register };
  }

  private async worksAt(tenantId: string, siteId: string): Promise<boolean> {
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    if (role === 'OWNER' || role === 'ADMIN') return true;
    const user = await resolveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    return (
      !!user &&
      (await hasActiveSiteMembership(this.prisma, tenantId, user.id, siteId))
    );
  }
}
