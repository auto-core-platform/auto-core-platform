import { WorkshopLineItemType } from '@prisma/client';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  BayKind,
  WorkshopHoliday,
  WorkshopOpeningHour,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { legacyAccessOfRole } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  PlannerGridResponseDto,
  PlannerQueryDto,
} from './dto/workshop-planner.dto.js';
import {
  PLANNER_SLOTS_DEFAULT_LIMIT,
  type PlannerSlotsQueryDto,
  type PlannerSlotsResponseDto,
} from './dto/workshop-planner-slots.dto.js';
import { findOccupyingHolds } from './workshop-booking-holds.js';
import {
  buildPlannerGrid,
  type PlannerBayRow,
} from './workshop-planner.grid.js';
import {
  effectiveHours as effectiveHoursForDate,
  type EffectiveHours,
} from './workshop-planner.hours.js';
import {
  plannerBayFilter,
  plannerLeaveFilter,
  plannerOrderFilter,
  plannerUnassignedOrderFilter,
} from './workshop-planner.queries.js';
import { loadPlannerTyreSets } from './workshop-planner.tyre-sets.js';
import {
  addIsoDays,
  formatLocalDate,
  eachLocalDate,
  isValidIsoDate,
  isWithinWorkshopDateRange,
  parseLocalDate,
  zonedWallClockToUtc,
} from './workshop-planner.time.js';
import { pickSlotProposals } from './workshop-planner.next-slots.js';
import {
  findMultiDaySlots,
  longestWorkdayMinutes,
  MULTI_DAY_SPILL_DAYS,
} from './workshop-planner.multi-day-slots.js';
import {
  findWorkshopSlots,
  type WorkshopSlotCandidate,
} from './workshop-planner.slots.js';
import {
  parsePlannerRange,
  plannerLeaveBounds,
  syntheticWindow,
} from './workshop-planner.window.js';
import {
  loadSiteSlotData,
  roundUpToSlotGrid,
} from './workshop-planner.slot-data.js';
import { WORKSHOP_DATE_OUT_OF_RANGE } from './workshop-board-handover.helpers.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';

/** Most unassigned orders listed on the planner; the response carries the real total. */
export const PLANNER_UNASSIGNED_LIMIT = 20;

/** Weeks (7 days each) searched for free slots before giving up. */
const SLOT_SEARCH_WEEKS = 8;

type NextSlotSearch = {
  tenantId: string;
  siteId: string;
  timeZone: string;
  now: Date;
  fromDate: string;
  durationMinutes: number;
  limit: number;
  bayId?: string;
};

/** First day after the searched weeks. */
function searchEndDate(fromDate: string): string {
  return addIsoDays(fromDate, SLOT_SEARCH_WEEKS * 7);
}

function localMidnight(timeZone: string, isoDate: string): Date {
  const { year, month, day } = parseLocalDate(isoDate);
  return zonedWallClockToUtc(timeZone, year, month, day, 0, 0);
}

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
    const now = new Date();
    const permissions = this.callerPermissions();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const unassignedWhere = {
      tenant_id: tenantId,
      site_id: siteId,
      ...plannerUnassignedOrderFilter(range),
    };
    const [
      activeBays,
      settings,
      holidays,
      orders,
      holds,
      unassignedOrders,
      unassignedTotal,
    ] = await Promise.all([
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
          ...plannerOrderFilter(range, query.bayId, now),
        },
        include: {
          customer: true,
          vehicle: true,
          mechanic: true,
          tasks: {
            where: { tenant_id: tenantId },
            select: {
              mechanic_id: true,
              mechanic: { select: { name: true } },
              line_items: {
                where: {
                  tenant_id: tenantId,
                  type: WorkshopLineItemType.LABOR,
                },
                select: {
                  quantity: true,
                  is_fixed_price: true,
                  standard_aw: true,
                },
              },
            },
          },
        },
      }),
      // Names of online requesters follow online_booking.request.read, like the list page itself (AUT-1895).
      permissions.has('online_booking.request.read')
        ? findOccupyingHolds(this.prisma, {
            tenantId,
            siteId,
            now: new Date(),
            bayId: query.bayId,
            overlapping: { from: range.from, to: range.to },
          })
        : Promise.resolve([]),
      // Orders without a bay never show on a bay row; with a bay filter the caller asked for that bay only.
      query.bayId
        ? Promise.resolve([])
        : this.prisma.workshopOrder.findMany({
            where: unassignedWhere,
            include: { customer: true, vehicle: true, mechanic: true },
            orderBy: [{ scheduled_start_at: 'asc' }, { order_number: 'asc' }],
            take: PLANNER_UNASSIGNED_LIMIT,
          }),
      query.bayId
        ? Promise.resolve(0)
        : this.prisma.workshopOrder.count({ where: unassignedWhere }),
    ]);

    const bays = await this.withRetiredBays(
      activeBays,
      orders,
      tenantId,
      siteId,
    );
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
        day_part: true,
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

    const tyreSetsByVehicle = permissions.has('tyre.set.read')
      ? await loadPlannerTyreSets(this.prisma, tenantId, siteId, orders)
      : undefined;

    return buildPlannerGrid({
      settings,
      range,
      bays,
      holidays,
      leaveRequests,
      orders,
      unassignedOrders,
      unassignedTotal,
      holds,
      todayWindow,
      tyreSetsByVehicle,
      now,
    });
  }

  /** Deactivated bays that still carry planned orders stay on the grid, so those orders are never lost. */
  private async withRetiredBays(
    activeBays: PlannerBayRow[],
    orders: Array<{ bay_id: string | null }>,
    tenantId: string,
    siteId: string,
  ): Promise<PlannerBayRow[]> {
    const known = new Set(activeBays.map((bay) => bay.id));
    const retiredIds = [
      ...new Set(
        orders
          .map((order) => order.bay_id)
          .filter((id): id is string => id !== null && !known.has(id)),
      ),
    ];
    if (retiredIds.length === 0) {
      return activeBays;
    }
    const retired = await this.prisma.bay.findMany({
      where: { tenant_id: tenantId, site_id: siteId, id: { in: retiredIds } },
    });
    return [...activeBays, ...retired].sort(
      (a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name),
    );
  }

  private callerPermissions(): ReadonlySet<string> {
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    return legacyAccessOfRole(role).permissions;
  }

  effectiveHours(
    isoDate: string,
    holidays: WorkshopHoliday[],
    openings: WorkshopOpeningHour[],
  ): EffectiveHours {
    return effectiveHoursForDate(isoDate, holidays, openings);
  }

  /**
   * Next free slots for staff of the active site (phone booking). Same engine as the online booking: opening hours,
   * holidays, booked bays and online holds. Searches week by week from `fromDate` and stops once `limit` proposals
   * are found.
   */
  async findNextSlots(
    query: PlannerSlotsQueryDto,
  ): Promise<PlannerSlotsResponseDto> {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const settings = await this.settingsService.getSettingsForSite(
      tenantId,
      siteId,
    );
    const timeZone = settings.timezone;
    const now = new Date();
    const today = formatLocalDate(now, timeZone);
    const requestedFrom = query.fromDate ?? today;
    if (!isValidIsoDate(requestedFrom)) {
      throw new BadRequestException('fromDate must be a valid date');
    }
    if (!isWithinWorkshopDateRange(requestedFrom, today)) {
      throw new BadRequestException({
        code: WORKSHOP_DATE_OUT_OF_RANGE,
        message: 'fromDate is outside the allowed range',
      });
    }
    // A date in the past starts the search today: slots in the past are never offered.
    const fromDate = requestedFrom < today ? today : requestedFrom;
    const durationMinutes = roundUpToSlotGrid(
      query.durationMinutes,
      settings.slot_minutes,
    );
    const limit = query.limit ?? PLANNER_SLOTS_DEFAULT_LIMIT;
    const search: NextSlotSearch = {
      tenantId,
      siteId,
      timeZone,
      now,
      fromDate,
      durationMinutes,
      limit,
      bayId: query.bayId,
    };
    const workdayMinutes = await this.longestWorkday(
      search,
      settings.openingHours,
    );
    const overOneDay = workdayMinutes > 0 && durationMinutes > workdayMinutes;
    const found =
      overOneDay && query.multiDay === 'true'
        ? await this.searchMultiDay(search)
        : await this.searchWeekByWeek(search);

    const picked = pickSlotProposals(found, limit);
    const bays = picked.length
      ? await this.prisma.bay.findMany({
          where: {
            tenant_id: tenantId,
            site_id: siteId,
            id: { in: [...new Set(picked.map((slot) => slot.bayId))] },
          },
          select: { id: true, name: true },
        })
      : [];
    const bayNames = new Map(bays.map((bay) => [bay.id, bay.name]));
    return {
      timezone: timeZone,
      durationMinutes,
      workdayMinutes,
      slots: picked.map((slot) => ({
        bayId: slot.bayId,
        bayName: bayNames.get(slot.bayId) ?? '',
        startAt: slot.startAt.toISOString(),
        endAt: slot.endAt.toISOString(),
      })),
    };
  }

  /** Working minutes of the longest day in the searched weeks. */
  private async longestWorkday(
    search: NextSlotSearch,
    openingHours: WorkshopOpeningHour[],
  ): Promise<number> {
    const holidays = await this.prisma.workshopHoliday.findMany({
      where: { tenant_id: search.tenantId, site_id: search.siteId },
    });
    const dates = eachLocalDate(
      localMidnight(search.timeZone, search.fromDate),
      localMidnight(search.timeZone, searchEndDate(search.fromDate)),
      search.timeZone,
    );
    return longestWorkdayMinutes(dates, { holidays, openingHours });
  }

  private async searchWeekByWeek(
    search: NextSlotSearch,
  ): Promise<WorkshopSlotCandidate[]> {
    const { tenantId, siteId, timeZone, now, durationMinutes } = search;
    const found: WorkshopSlotCandidate[] = [];
    let weekStart = search.fromDate;
    for (let week = 0; week < SLOT_SEARCH_WEEKS; week += 1) {
      const nextWeekStart = addIsoDays(weekStart, 7);
      const windowStart = localMidnight(timeZone, weekStart);
      const result = await this.listAvailableSlots({
        tenantId,
        siteId,
        from: (windowStart > now ? windowStart : now).toISOString(),
        to: localMidnight(timeZone, nextWeekStart).toISOString(),
        durationMinutes,
        bayId: search.bayId,
      });
      found.push(...result.slots);
      weekStart = nextWeekStart;
      if (pickSlotProposals(found, search.limit).length >= search.limit) {
        break;
      }
    }
    return found;
  }

  /** One load over all searched weeks: a window over several days does not fit the weekly ranges. */
  private async searchMultiDay(
    search: NextSlotSearch,
  ): Promise<WorkshopSlotCandidate[]> {
    const { tenantId, siteId, timeZone, now, bayId } = search;
    const searchEnd = searchEndDate(search.fromDate);
    const from = localMidnight(timeZone, search.fromDate);
    const range = {
      from: from > now ? from : now,
      to: localMidnight(timeZone, addIsoDays(searchEnd, MULTI_DAY_SPILL_DAYS)),
    };
    const data = await loadSiteSlotData(
      { prisma: this.prisma, settings: this.settingsService },
      { tenantId, siteId, range, bayId },
    );
    if (bayId && data.bays.length === 0) {
      throw new NotFoundException(`Bay ${bayId} not found`);
    }
    return findMultiDaySlots(
      { ...data, range, durationMinutes: search.durationMinutes },
      addIsoDays(searchEnd, -1),
    );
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
    bayKind?: BayKind | null;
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
        bayKind: input.bayKind,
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
