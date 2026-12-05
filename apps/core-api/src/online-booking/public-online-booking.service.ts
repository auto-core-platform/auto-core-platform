import { Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { WorkshopPlannerService } from '../workshop/workshop-planner.service.js';
import { WorkshopSettingsService } from '../workshop/workshop-settings.service.js';
import type { PublicSlotsQueryDto } from './dto/public-online-booking.dto.js';
import {
  ONLINE_BOOKING_NOT_FOUND,
  PUBLIC_SLUG_PATTERN,
} from './online-booking.constants.js';
import { PublicOnlineBookingLookup } from './public-online-booking.lookup.js';

export type PublicSlotsView = {
  timezone: string;
  appointmentType: { id: string; name: string; durationMinutes: number };
  slots: { startAt: string; endAt: string }[];
};

/** Appointment duration rounded up to the site slot grid (ADR-0041 §2). */
export function roundUpToSlotGrid(
  durationMinutes: number,
  slotMinutes: number,
): number {
  return Math.ceil(durationMinutes / slotMinutes) * slotMinutes;
}

/**
 * Public, unauthenticated slot list of one site (ADR-0041 §3, §6.6). The slug resolves to `{ tenantId, siteId }`
 * server-side; both are then passed explicitly to the slot engine. Only start and end times leave this service.
 *
 * Occupancy is scheduled orders for now. Verified holds (N1-3a), the online share of capacity, `min_lead_hours`
 * and `max_days_ahead` are added to the slot engine when their settings exist; the response shape stays stable.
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
    const { tenantId, siteId } = site;
    this.tenantContext.setPublicOnlineBookingTenant(tenantId);

    const type = await this.prisma.workshopAppointmentType.findFirst({
      where: {
        id: query.appointmentTypeId,
        tenant_id: tenantId,
        is_active: true,
        is_online_bookable: true,
      },
      select: { id: true, name: true, default_duration_minutes: true },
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
    });

    // Bays are interchangeable for the customer: one entry per start time, no bay data.
    const starts = new Map<number, { startAt: string; endAt: string }>();
    for (const slot of result.slots) {
      starts.set(slot.startAt.getTime(), {
        startAt: slot.startAt.toISOString(),
        endAt: slot.endAt.toISOString(),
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

  private notFound(): NotFoundException {
    return new NotFoundException(ONLINE_BOOKING_NOT_FOUND);
  }
}
