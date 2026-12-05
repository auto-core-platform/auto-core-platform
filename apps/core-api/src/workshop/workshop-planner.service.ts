import { Injectable, NotFoundException } from '@nestjs/common';
import type { WorkshopHoliday, WorkshopOpeningHour } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { legacyAccessOfRole } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  PlannerGridResponseDto,
  PlannerQueryDto,
} from './dto/workshop-planner.dto.js';
import { buildPlannerGrid } from './workshop-planner.grid.js';
import {
  effectiveHours as effectiveHoursForDate,
  type EffectiveHours,
} from './workshop-planner.hours.js';
import {
  plannerBayFilter,
  plannerLeaveFilter,
  plannerOrderFilter,
} from './workshop-planner.queries.js';
import { loadPlannerTyreSets } from './workshop-planner.tyre-sets.js';
import { formatLocalDate } from './workshop-planner.time.js';
import {
  findWorkshopSlots,
  type WorkshopSlotCandidate,
} from './workshop-planner.slots.js';
import {
  parsePlannerRange,
  plannerLeaveBounds,
  syntheticWindow,
} from './workshop-planner.window.js';
import { loadSiteSlotData } from './workshop-planner.slot-data.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';

@Injectable()
export class WorkshopPlannerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly settingsService: WorkshopSettingsService,
  ) {}

  async getPlanner(query: PlannerQueryDto): Promise<PlannerGridResponseDto> {
    const range = parsePlannerRange(query);
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const [bays, settings, holidays, orders] = await Promise.all([
      this.prisma.bay.findMany({
        where: {
          tenant_id: tenantId,
          site_id: siteId,
          ...plannerBayFilter(query.bayId),
        },
        orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
      }),
      this.settingsService.getSettingsForSite(tenantId, siteId),
      this.prisma.workshopHoliday.findMany({
        where: { tenant_id: tenantId, site_id: siteId },
      }),
      this.prisma.workshopOrder.findMany({
        where: {
          tenant_id: tenantId,
          site_id: siteId,
          ...plannerOrderFilter(range, query.bayId),
        },
        include: { customer: true, vehicle: true, mechanic: true },
      }),
    ]);

    const timezone = settings.timezone;
    const leaveRequests = await this.prisma.leaveRequest.findMany({
      where: {
        tenant_id: tenantId,
        ...plannerLeaveFilter(plannerLeaveBounds(range, timezone)),
      },
      select: {
        id: true,
        employee_id: true,
        start_on: true,
        end_on: true,
        employee: { select: { id: true, name: true } },
      },
      orderBy: [{ start_on: 'asc' }, { employee_id: 'asc' }],
    });
    const todayLocal = formatLocalDate(new Date(), timezone);
    const todayWindow = syntheticWindow(
      timezone,
      todayLocal,
      this.effectiveHours(todayLocal, holidays, settings.openingHours),
    );

    const tyreSetsByVehicle = this.canReadTyreSets()
      ? await loadPlannerTyreSets(this.prisma, tenantId, siteId, orders)
      : undefined;

    return buildPlannerGrid({
      settings,
      range,
      bays,
      holidays,
      leaveRequests,
      orders,
      todayWindow,
      tyreSetsByVehicle,
    });
  }

  private canReadTyreSets(): boolean {
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    return legacyAccessOfRole(role).permissions.has('tyre.set.read');
  }

  effectiveHours(
    isoDate: string,
    holidays: WorkshopHoliday[],
    openings: WorkshopOpeningHour[],
  ): EffectiveHours {
    return effectiveHoursForDate(isoDate, holidays, openings);
  }

  /**
   * Slot lookup for one site. Tenant and site are always explicit: this method never reads the request
   * context, so a caller without a session (the public booking route) cannot pick up an ambient tenant.
   */
  async listAvailableSlots(input: {
    tenantId: string;
    siteId: string;
    from: string;
    to: string;
    durationMinutes: number;
    bayId?: string;
  }): Promise<{
    timezone: string;
    slotMinutes: number;
    range: { from: string; to: string };
    durationMinutes: number;
    slots: WorkshopSlotCandidate[];
  }> {
    const range = parsePlannerRange({ from: input.from, to: input.to });
    const data = await loadSiteSlotData(
      { prisma: this.prisma, settings: this.settingsService },
      {
        tenantId: input.tenantId,
        siteId: input.siteId,
        range,
        bayId: input.bayId,
      },
    );

    if (input.bayId && data.bays.length === 0) {
      throw new NotFoundException(`Bay ${input.bayId} not found`);
    }

    const slots = findWorkshopSlots({
      ...data,
      range,
      durationMinutes: input.durationMinutes,
    });

    return {
      timezone: data.timeZone,
      slotMinutes: data.slotMinutes,
      range: { from: range.from.toISOString(), to: range.to.toISOString() },
      durationMinutes: input.durationMinutes,
      slots,
    };
  }
}
