import { ruleBringAt } from '../workshop/workshop-bring-time.js';
import { Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { isEmailDeliveryAvailable } from '../notifications/notification-delivery.config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { WorkshopPlannerService } from '../workshop/workshop-planner.service.js';
import { plannerBayFilter } from '../workshop/workshop-planner.queries.js';
import { WorkshopSettingsService } from '../workshop/workshop-settings.service.js';
import { roundUpToSlotGrid } from '../workshop/workshop-planner.slot-data.js';
import type {
  PublicSiteProfileDto,
  PublicSlotsQueryDto,
} from './dto/public-online-booking.dto.js';
import {
  ONLINE_BOOKING_NOT_FOUND,
  ONLINE_BOOKING_RETENTION,
  PUBLIC_SLUG_PATTERN,
} from './online-booking.constants.js';
import {
  isInsideBookingWindow,
  keepSlotsOnDaysWithOnlineRoom,
} from './online-booking-limits.js';
import {
  bookingAddress,
  type AddressColumns,
} from './online-booking-address.js';
import { PublicOnlineBookingLookup } from './public-online-booking.lookup.js';

export type PublicSlotsView = {
  timezone: string;
  appointmentType: { id: string; name: string; durationMinutes: number };
  slots: { startAt: string; endAt: string; bringAt?: string }[];
};

type IdentityRow = AddressColumns & {
  name: string;
  legal_entity: AddressColumns & { name: string; phone: string | null };
  onlineBookingSettings: { privacy_notice_url: string | null } | null;
};

/** Name, address and phone as the booking mails give them: the legal entity is the controller. */
function publicIdentity(row: IdentityRow) {
  const address = bookingAddress(row);
  return {
    workshopName: row.legal_entity.name.trim(),
    siteName: row.name,
    addressStreet: address.address_street?.trim() || null,
    addressZip: address.address_zip?.trim() || null,
    addressCity: address.address_city?.trim() || null,
    privacyNoticeUrl: row.onlineBookingSettings?.privacy_notice_url ?? null,
    phone: row.legal_entity.phone?.trim() || null,
  };
}

/**
 * Public, unauthenticated slot list of one site (ADR-0041 §3, §6.6). The slug resolves to `{ tenantId, siteId }`
 * server-side; both are then passed explicitly to the slot engine. Only start and end times leave this service.
 *
 * Occupancy is scheduled orders and holds. Slots outside `[now + min_lead_hours, now + max_days_ahead]` and days at
 * the daily cap or online share are dropped with the same functions the booking check uses (AUT-2516, AUT-3432).
 */
@Injectable()
export class PublicOnlineBookingService {
  constructor(
    private readonly lookup: PublicOnlineBookingLookup,
    private readonly tenantContext: TenantContextService,
    private readonly prisma: PrismaService,
    private readonly settings: WorkshopSettingsService,
    private readonly planner: WorkshopPlannerService,
  ) {}

  async listSlots(
    slug: string,
    query: PublicSlotsQueryDto,
  ): Promise<PublicSlotsView> {
    const site = PUBLIC_SLUG_PATTERN.test(slug)
      ? await this.lookup.findBySlug(slug)
      : null;
    if (!site?.onlineBookingEnabled) {
      throw this.notFound();
    }
    const { tenantId, siteId, limits } = site;
    this.tenantContext.setPublicOnlineBookingTenant(tenantId);

    const type = await this.prisma.workshopAppointmentType.findFirst({
      where: {
        id: query.appointmentTypeId,
        tenant_id: tenantId,
        is_active: true,
        is_online_bookable: true,
      },
      select: {
        id: true,
        name: true,
        default_duration_minutes: true,
        required_bay_kind: true,
      },
    });
    if (!type) {
      throw this.notFound();
    }

    const siteSettings = await this.settings.getSettingsForSite(
      tenantId,
      siteId,
    );
    const durationMinutes = roundUpToSlotGrid(
      type.default_duration_minutes,
      siteSettings.slot_minutes,
    );
    const result = await this.planner.listAvailableSlots({
      tenantId,
      siteId,
      from: query.from,
      to: query.to,
      durationMinutes,
      bayKind: type.required_bay_kind,
    });

    // Bays are interchangeable for the customer: one entry per start time, no bay data.
    // Same window as the booking check: no past slots, none inside the lead time, none beyond the horizon (AUT-2516).
    const now = new Date();
    const starts = new Map<number, PublicSlotsView['slots'][number]>();
    const inWindow = result.slots.filter((slot) =>
      isInsideBookingWindow(slot.startAt, now, limits),
    );
    const [holidays, activeBayCount] = await Promise.all([
      this.prisma.workshopHoliday.findMany({
        where: { tenant_id: tenantId, site_id: siteId },
      }),
      this.prisma.bay.count({
        where: { tenant_id: tenantId, site_id: siteId, ...plannerBayFilter() },
      }),
    ]);
    const open = await keepSlotsOnDaysWithOnlineRoom(this.prisma, inWindow, {
      site: { tenantId, siteId, ...limits },
      now,
      timeZone: result.timezone,
      holidays,
      openingHours: siteSettings.openingHours,
      activeBayCount,
      durationMinutes,
    });
    for (const slot of open) {
      // AUT-4622: the page names when to bring the car, by the same rule the accepted order gets.
      const bringAt = ruleBringAt({
        start: slot.startAt,
        defaultTime: siteSettings.bring_time_default,
        customerWaits: false,
        now,
        calendar: {
          timeZone: result.timezone,
          holidays,
          openingHours: siteSettings.openingHours,
        },
      });
      starts.set(slot.startAt.getTime(), {
        startAt: slot.startAt.toISOString(),
        endAt: slot.endAt.toISOString(),
        ...(bringAt ? { bringAt: bringAt.toISOString() } : {}),
      });
    }
    return {
      timezone: result.timezone,
      appointmentType: {
        id: type.id,
        name: type.name,
        durationMinutes,
      },
      slots: [...starts.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, value]) => value),
    };
  }

  /**
   * Site profile for the booking page: legal entity and site name, address, privacy notice link, the
   * online-bookable types and the limits the page needs to explain itself. No customer, order or capacity data (ADR-0041 §3).
   */
  async getProfile(slug: string): Promise<PublicSiteProfileDto> {
    const site = PUBLIC_SLUG_PATTERN.test(slug)
      ? await this.lookup.findBySlug(slug)
      : null;
    if (!site?.onlineBookingEnabled) {
      throw this.notFound();
    }
    const { tenantId, siteId, limits } = site;
    this.tenantContext.setPublicOnlineBookingTenant(tenantId);

    const [row, types, siteSettings, bayKinds] = await Promise.all([
      this.prisma.site.findFirst({
        where: { id: siteId, tenant_id: tenantId },
        select: {
          name: true,
          address_street: true,
          address_zip: true,
          address_city: true,
          legal_entity: {
            select: {
              name: true,
              phone: true,
              address_street: true,
              address_zip: true,
              address_city: true,
            },
          },
          onlineBookingSettings: { select: { privacy_notice_url: true } },
        },
      }),
      this.prisma.workshopAppointmentType.findMany({
        where: {
          tenant_id: tenantId,
          is_active: true,
          is_online_bookable: true,
        },
        orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          default_duration_minutes: true,
          required_bay_kind: true,
        },
      }),
      this.settings.getSettingsForSite(tenantId, siteId),
      this.prisma.bay.findMany({
        where: { tenant_id: tenantId, site_id: siteId, is_active: true },
        select: { kind: true },
        distinct: ['kind'],
      }),
    ]);
    // A type whose required bay kind has no active bay at this site would show no slot at all (AUT-2630).
    const kinds = new Set(bayKinds.map((bay) => bay.kind));
    if (!row) {
      throw this.notFound();
    }
    return {
      ...publicIdentity(row),
      timezone: siteSettings.timezone,
      maxDaysAhead: limits.maxDaysAhead,
      minLeadHours: limits.minLeadHours,
      holdTtlHours: limits.holdTtlHours,
      emailDeliveryAvailable: isEmailDeliveryAvailable(),
      retention: ONLINE_BOOKING_RETENTION,
      appointmentTypes: types
        .filter(
          (type) =>
            !type.required_bay_kind || kinds.has(type.required_bay_kind),
        )
        .map((type) => ({
          id: type.id,
          name: type.name,
          durationMinutes: roundUpToSlotGrid(
            type.default_duration_minutes,
            siteSettings.slot_minutes,
          ),
        })),
    };
  }

  private notFound(): NotFoundException {
    return new NotFoundException(ONLINE_BOOKING_NOT_FOUND);
  }
}
