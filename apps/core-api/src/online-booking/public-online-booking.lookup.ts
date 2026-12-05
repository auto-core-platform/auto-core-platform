import { Injectable } from '@nestjs/common';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';

/** Site named by a public slug. Untrusted input resolved to the tenant and site that own it. */
export type PublicOnlineBookingSite = {
  tenantId: string;
  siteId: string;
  onlineBookingEnabled: boolean;
  /** Per-site limits of ADR-0041 §3, used by the booking request path (AUT-1151). */
  limits: PublicBookingLimits;
};

export type PublicBookingLimits = {
  dailyOnlineCap: number;
  maxOpenHolds: number;
  onlineSharePercent: number;
  holdTtlHours: number;
  minLeadHours: number;
  maxDaysAhead: number;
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
        onlineBookingSettings: {
          select: {
            daily_online_cap: true,
            max_open_holds: true,
            online_share_percent: true,
            hold_ttl_hours: true,
            min_lead_hours: true,
            max_days_ahead: true,
          },
        },
      },
    });
    const settings = row?.onlineBookingSettings;
    if (!row || !settings || !row.tenant.is_active) {
      return null;
    }
    return {
      tenantId: row.tenant_id,
      siteId: row.id,
      onlineBookingEnabled: row.tenant.online_booking_enabled,
      limits: {
        dailyOnlineCap: settings.daily_online_cap,
        maxOpenHolds: settings.max_open_holds,
        onlineSharePercent: settings.online_share_percent,
        holdTtlHours: settings.hold_ttl_hours,
        minLeadHours: settings.min_lead_hours,
        maxDaysAhead: settings.max_days_ahead,
      },
    };
  }
}
