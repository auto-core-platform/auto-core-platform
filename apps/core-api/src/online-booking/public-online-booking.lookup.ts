import { Injectable } from '@nestjs/common';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';

/** Site named by a public slug. Untrusted input resolved to the tenant and site that own it. */
export type PublicOnlineBookingSite = {
  tenantId: string;
  siteId: string;
  onlineBookingEnabled: boolean;
};

/**
 * The only pre-tenant read of a public booking slug (ADR-0041 §3). It reads through the allowlisted `site`
 * delegate, filtered by the slug of the site's online booking settings, and is listed in
 * system-prisma-allowlist.md. Every later query runs through PrismaService under the tenant this row names.
 */
@Injectable()
export class PublicOnlineBookingLookup {
  constructor(private readonly systemPrisma: SystemPrismaService) {}

  async findBySlug(slug: string): Promise<PublicOnlineBookingSite | null> {
    const row = await this.systemPrisma.site.findFirst({
      where: { is_active: true, onlineBookingSettings: { public_slug: slug } },
      select: {
        id: true,
        tenant_id: true,
        tenant: { select: { is_active: true, online_booking_enabled: true } },
      },
    });
    if (!row || !row.tenant.is_active) {
      return null;
    }
    return {
      tenantId: row.tenant_id,
      siteId: row.id,
      onlineBookingEnabled: row.tenant.online_booking_enabled,
    };
  }
}
