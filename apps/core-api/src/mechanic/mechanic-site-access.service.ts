import { Injectable } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * AUT-2705 / ADR-0022: the sites a mechanic may work on are the sites where the signed-in user holds an
 * active `SiteMembership` (not the currently selected site). A revoked membership or an inactive site drops out.
 */
@Injectable()
export class MechanicSiteAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async memberSiteIds(): Promise<string[]> {
    const user = this.tenantContext.getAuthenticatedUser();
    if (!user?.tenantId || !user.userId) return [];
    const rows = await this.prisma.siteMembership.findMany({
      where: {
        tenant_id: user.tenantId,
        is_active: true,
        site: { is_active: true },
        tenantMember: { is_active: true },
        user: { firebaseUid: user.userId },
      },
      select: { site_id: true },
    });
    return rows.map((row) => row.site_id);
  }
}
