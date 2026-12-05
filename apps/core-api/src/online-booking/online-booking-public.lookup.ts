import { Injectable } from '@nestjs/common';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';

/** What a slug resolves to: the tenant and site that own it, and the site's online booking limits. */
export type PublicBookingSite = {
  tenantId: string;
  siteId: string;
  dailyOnlineCap: number;
  maxOpenHolds: number;
  onlineSharePercent: number;
  holdTtlHours: number;
  minLeadHours: number;
  maxDaysAhead: number;
};

/**
 * The only pre-tenant read of online booking settings (ADR-0041 §3). It is listed in system-prisma-allowlist.md.
 * A slug counts only while the tenant flag is on and tenant and site are active, so every other case is the same
 * "not found" to the caller. Every later query runs through PrismaService under the tenant this row names.
 */
@Injectable()
export class OnlineBookingPublicLookup {
  constructor(private readonly systemPrisma: SystemPrismaService) {}

  async findBySlug(slug: string): Promise<PublicBookingSite | null> {
    const row = await this.systemPrisma.workshopOnlineBookingSettings.findFirst(
      {
        where: {
          public_slug: slug,
          tenant: { is: { online_booking_enabled: true, is_active: true } },
          site: { is: { is_active: true } },
        },
        select: {
          tenant_id: true,
          site_id: true,
          daily_online_cap: true,
          max_open_holds: true,
          online_share_percent: true,
          hold_ttl_hours: true,
          min_lead_hours: true,
          max_days_ahead: true,
        },
      },
    );
    if (!row) {
      return null;
    }
    return {
      tenantId: row.tenant_id,
      siteId: row.site_id,
      dailyOnlineCap: row.daily_online_cap,
      maxOpenHolds: row.max_open_holds,
      onlineSharePercent: row.online_share_percent,
      holdTtlHours: row.hold_ttl_hours,
      minLeadHours: row.min_lead_hours,
      maxDaysAhead: row.max_days_ahead,
    };
  }
}
