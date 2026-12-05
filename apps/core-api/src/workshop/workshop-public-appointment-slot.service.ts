import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  appointmentInvalid,
  slotUnavailable,
} from './workshop-public-appointment.errors.js';
import { findOccupyingHolds } from './workshop-booking-holds.js';
import type { PlannerBookableOrder } from './workshop-planner.bookings.js';
import {
  plannerBayFilter,
  plannerOrderFilter,
} from './workshop-planner.queries.js';
import {
  findWorkshopSlots,
  type FindWorkshopSlotsInput,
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

type SiteSlotData = Omit<FindWorkshopSlotsInput, 'range' | 'durationMinutes'>;

function roundUpToGrid(minutes: number, slotMinutes: number): number {
  return Math.ceil(minutes / slotMinutes) * slotMinutes;
}

/**
 * Slot checks of the public appointment API. They use the planner slot engine with an explicit site,
 * because an API key has no ambient site (ADR-0042 sections 1 and 4). Nothing here writes.
 */
@Injectable()
export class WorkshopPublicAppointmentSlotService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly settings: WorkshopSettingsService,
  ) {}

  /** Duration in minutes of the request, rounded up to the site grid. */
  async resolveDurationMinutes(
    siteId: string,
    input: { appointmentTypeId?: string; durationMinutes?: number },
  ): Promise<number> {
    const tenantId = await this.tenantContext.getTenantId();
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
    return roundUpToGrid(minutes, site.slot_minutes);
  }

  /** Free bay windows of a site inside a planner range (at most 8 days). */
  async listSlots(
    siteId: string,
    input: { from: string; to: string; durationMinutes: number },
  ): Promise<{
    slotMinutes: number;
    timezone: string;
    slots: WorkshopSlotCandidate[];
  }> {
    const range = parsePlannerRange(input);
    const data = await this.loadSiteData(siteId, range);
    return {
      slotMinutes: data.slotMinutes,
      timezone: data.timeZone,
      slots: findWorkshopSlots({
        ...data.slotInput,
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
    const endAt = new Date(startMs + input.durationMinutes * 60_000);
    const range = { from: input.startAt, to: endAt };
    const data = await this.loadSiteData(siteId, range);
    const slotInput = {
      ...data.slotInput,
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
    const empty = findWorkshopSlots({ ...slotInput, orders: [], holds: [] });
    if (empty.some((slot) => slot.startAt.getTime() === startMs)) {
      throw slotUnavailable();
    }
    const dayMs = 24 * 60 * 60 * 1000;
    const broad = findWorkshopSlots({
      ...slotInput,
      orders: [],
      holds: [],
      range: { from: new Date(startMs - dayMs), to: new Date(startMs + dayMs) },
    });
    const coversStart = broad.some(
      (slot) =>
        slot.startAt.getTime() < startMs && slot.endAt.getTime() > startMs,
    );
    throw appointmentInvalid(coversStart ? 'OFF_GRID' : 'OUTSIDE_HOURS');
  }

  private async loadSiteData(
    siteId: string,
    range: { from: Date; to: Date },
  ): Promise<{
    slotMinutes: number;
    timeZone: string;
    slotInput: SiteSlotData;
  }> {
    const tenantId = await this.tenantContext.getTenantId();
    const now = new Date();
    const [bays, site, holidays, orders, holds] = await Promise.all([
      this.prisma.bay.findMany({
        where: { tenant_id: tenantId, site_id: siteId, ...plannerBayFilter() },
        orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
        select: { id: true, sort_order: true },
      }),
      this.settings.getSettingsForSite(tenantId, siteId),
      this.prisma.workshopHoliday.findMany({
        where: { tenant_id: tenantId, site_id: siteId },
      }),
      this.prisma.workshopOrder.findMany({
        where: {
          tenant_id: tenantId,
          site_id: siteId,
          ...plannerOrderFilter(range),
        },
        select: {
          id: true,
          order_number: true,
          status: true,
          bay_id: true,
          mechanic_id: true,
          scheduled_start_at: true,
          scheduled_end_at: true,
          vehicle: {
            select: { id: true, make: true, model: true, year: true },
          },
        },
      }),
      findOccupyingHolds(this.prisma, {
        tenantId,
        siteId,
        now,
        overlapping: range,
      }),
    ]);
    return {
      slotMinutes: site.slot_minutes,
      timeZone: site.timezone,
      slotInput: {
        timeZone: site.timezone,
        slotMinutes: site.slot_minutes,
        bays,
        holidays,
        openingHours: site.openingHours,
        orders: orders as PlannerBookableOrder[],
        holds,
        now,
      },
    };
  }
}
