import { Injectable } from '@nestjs/common';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';

/** Site named by a public slug. Untrusted input resolved to the tenant and site that own it. */
export type PublicOnlineBookingSite = {
  tenantId: string;
  siteId: string;
  onlineBookingEnabled: boolean;
};

/**
 * The only pre-tenant read of a public booking slug (ADR-0041 §3). It is listed in system-prisma-allowlist.md.
 * Every later query runs through PrismaService under the tenant this row names.
 */
@Injectable()
export class PublicOnlineBookingLookup {
  constructor(private readonly systemPrisma: SystemPrismaService) {}

  async findBySlug(slug: string): Promise<PublicOnlineBookingSite | null> {
    const row = await this.systemPrisma.workshopOnlineBookingSettings.findFirst(
      {
        where: { public_slug: slug },
        select: {
          tenant_id: true,
          site_id: true,
          tenant: { select: { is_active: true, online_booking_enabled: true } },
          site: { select: { is_active: true } },
        },
      },
    );
    if (!row || !row.tenant.is_active || !row.site.is_active) {
      return null;
    }
    return {
      tenantId: row.tenant_id,
      siteId: row.site_id,
      onlineBookingEnabled: row.tenant.online_booking_enabled,
    };
  }
}
