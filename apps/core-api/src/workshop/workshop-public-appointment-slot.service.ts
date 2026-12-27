import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  appointmentInvalid,
  slotUnavailable,
} from './workshop-public-appointment.errors.js';
import {
  appointmentEnd,
  loadSiteSlotData,
  roundUpToSlotGrid,
} from './workshop-planner.slot-data.js';
import {
  findWorkshopSlots,
  type WorkshopSlotCandidate,
} from './workshop-planner.slots.js';
import { parsePlannerRange } from './workshop-planner.window.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';

/** Lead time and horizon of a partner appointment request (ADR-0042 section 4, code constants in v1). */
export const PUBLIC_APPOINTMENT_MIN_LEAD_MS = 2 * 60 * 60 * 1000;
export const PUBLIC_APPOINTMENT_MAX_AHEAD_MS = 90 * 24 * 60 * 60 * 1000;

export type PublicAppointmentWindow = {
  bayId: string;
  startAt: Date;
  endAt: Date;
  durationMinutes: number;
  slotMinutes: number;
};

/**
 * Slot checks of the public appointment API. They use the planner slot engine with an explicit site,
 * because an API key has no ambient site (ADR-0042 sections 1 and 4). Tenant and site are explicit arguments of
 * every method; the service never reads the request context. Nothing here writes.
 */
@Injectable()
export class WorkshopPublicAppointmentSlotService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: WorkshopSettingsService,
  ) {}

  /** Duration in minutes of the request, rounded up to the site grid. */
  async resolveDurationMinutes(
    tenantId: string,
    siteId: string,
    input: { appointmentTypeId?: string; durationMinutes?: number },
  ): Promise<number> {
    const site = await this.settings.getSettingsForSite(tenantId, siteId);
    let minutes = input.durationMinutes;
    if (input.appointmentTypeId) {
      const type = await this.prisma.workshopAppointmentType.findFirst({
        where: {
          id: input.appointmentTypeId,
          tenant_id: tenantId,
          is_active: true,
        },
        select: { default_duration_minutes: true },
      });
      if (!type) {
        throw appointmentInvalid('TYPE_INACTIVE');
      }
      minutes = type.default_duration_minutes;
    }
    if (!minutes) {
      throw appointmentInvalid('DURATION_REQUIRED');
    }
    return roundUpToSlotGrid(minutes, site.slot_minutes);
  }

  /** Free bay windows of a site inside a planner range (at most 8 days). */
  async listSlots(
    tenantId: string,
    siteId: string,
    input: { from: string; to: string; durationMinutes: number },
  ): Promise<{
    slotMinutes: number;
    timezone: string;
    slots: WorkshopSlotCandidate[];
  }> {
    const range = parsePlannerRange(input);
    const data = await this.loadSiteData(tenantId, siteId, range);
    return {
      slotMinutes: data.slotMinutes,
      timezone: data.timeZone,
      slots: findWorkshopSlots({
        ...data,
        range,
        durationMinutes: input.durationMinutes,
      }),
    };
  }

  /**
   * First free bay (slot-engine order) for exactly this window, or a 422 with one reason, or 409 when the
   * window is valid but every bay is taken. Holds are not written (ADR-0042 section 4).
   */
  async resolveWindow(
    tenantId: string,
    siteId: string,
    input: { startAt: Date; durationMinutes: number },
  ): Promise<PublicAppointmentWindow> {
    const now = new Date();
    const startMs = input.startAt.getTime();
    if (startMs < now.getTime() + PUBLIC_APPOINTMENT_MIN_LEAD_MS) {
      throw appointmentInvalid('TOO_SOON');
    }
    if (startMs > now.getTime() + PUBLIC_APPOINTMENT_MAX_AHEAD_MS) {
      throw appointmentInvalid('TOO_FAR_AHEAD');
    }
    const endAt = await this.resolveEnd(tenantId, siteId, input);
    if (!endAt) {
      throw appointmentInvalid('OUTSIDE_HOURS');
    }
    const range = { from: input.startAt, to: endAt };
    const data = await this.loadSiteData(tenantId, siteId, range);
    const slotInput = {
      ...data,
      range,
      durationMinutes: input.durationMinutes,
    };

    const free = findWorkshopSlots(slotInput).find(
      (slot) => slot.startAt.getTime() === startMs,
    );
    if (free) {
      return {
        bayId: free.bayId,
        startAt: input.startAt,
        endAt,
        durationMinutes: input.durationMinutes,
        slotMinutes: data.slotMinutes,
      };
    }

    // Distinguish the reason: with no bookings, is the window valid for the site calendar?
    const calendarOnly = {
      ...slotInput,
      orders: [],
      holds: [],
      mechanicFreeMinutes: undefined,
    };
    const empty = findWorkshopSlots(calendarOnly);
    if (empty.some((slot) => slot.startAt.getTime() === startMs)) {
      throw slotUnavailable();
    }
    const dayMs = 24 * 60 * 60 * 1000;
    const broad = findWorkshopSlots({
      ...calendarOnly,
      range: { from: new Date(startMs - dayMs), to: new Date(startMs + dayMs) },
    });
    const coversStart = broad.some(
      (slot) =>
        slot.startAt.getTime() < startMs && slot.endAt.getTime() > startMs,
    );
    throw appointmentInvalid(coversStart ? 'OFF_GRID' : 'OUTSIDE_HOURS');
  }

  /** End of the requested work by the site calendar; null when it would start in the break (AUT-3440). */
  private async resolveEnd(
    tenantId: string,
    siteId: string,
    input: { startAt: Date; durationMinutes: number },
  ): Promise<Date | null> {
    const [settings, holidays] = await Promise.all([
      this.settings.getSettingsForSite(tenantId, siteId),
      this.prisma.workshopHoliday.findMany({
        where: { tenant_id: tenantId, site_id: siteId },
      }),
    ]);
    return appointmentEnd(input.startAt, input.durationMinutes, {
      timeZone: settings.timezone,
      holidays,
      openingHours: settings.openingHours,
    });
  }

  private loadSiteData(
    tenantId: string,
    siteId: string,
    range: { from: Date; to: Date },
  ) {
    return loadSiteSlotData(
      { prisma: this.prisma, settings: this.settings },
      { tenantId, siteId, range },
    );
  }
}
