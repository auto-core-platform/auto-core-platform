import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  EmployeeRole,
  LeaveRequestStatus,
  WorkshopLineItemType,
  WorkshopOrderStatus,
} from '@prisma/client';
import { runWithExplicitSite } from '../common/services/explicit-site.storage.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  WorkshopCapacityQueryDto,
  WorkshopCapacityWeekDto,
} from './dto/workshop-capacity.dto.js';
import {
  buildCapacityBays,
  buildCapacityDays,
  buildCapacityTotals,
  buildUnassignedCells,
  CAPACITY_DAY_COUNT,
  holdToCapacitySource,
  splitRowsByMechanic,
  toCapacityOrderRows,
} from './workshop-capacity.helpers.js';
import {
  FINISHED_CAPACITY_STATUSES,
  loadCompletionDays,
} from './workshop-capacity.finished.js';
import {
  buildCapacityMechanics,
  buildCapacityStaffing,
  worksAtSiteOn,
  type CapacityMechanicInput,
} from './workshop-capacity.mechanics.js';
import { legacyAccessOfRole } from '../permissions/permission-resolver.js';
import { findOccupyingHolds } from './workshop-booking-holds.js';
import { effectiveHours } from './workshop-planner.hours.js';
import {
  addIsoDays,
  formatLocalDate,
  formatUtcDate,
  isoMondayOnOrBefore,
  isValidIsoDate,
  isWithinWorkshopDateRange,
  parseLocalDate,
  upcomingIsoMonday,
  zonedWallClockToUtc,
} from './workshop-planner.time.js';
import { WORKSHOP_DATE_OUT_OF_RANGE } from './workshop-board-handover.helpers.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';

const ACTIVE_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.SCHEDULED,
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];
const ON_FLOOR_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];

/**
 * Read-only capacity grid for the active site: bays x days with planned labor
 * hours per order and the free hours left in each bay's working day.
 */
@Injectable()
export class WorkshopCapacityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly settingsService: WorkshopSettingsService,
  ) {}

  async getCapacityWeek(
    query: WorkshopCapacityQueryDto,
  ): Promise<WorkshopCapacityWeekDto> {
    const { siteId: requestedSiteId, ...weekQuery } = query;
    if (!requestedSiteId) {
      return this.buildCapacityWeek(weekQuery);
    }
    // View filter only (AUT-1910): the explicit site is scoped to this call
    // chain and never written to the user's active site.
    return runWithExplicitSite(requestedSiteId, async () => {
      if (!(await this.siteContext.findSiteId())) {
        throw new ForbiddenException('No access to the requested site');
      }
      return this.buildCapacityWeek(weekQuery);
    });
  }

  private async buildCapacityWeek(
    query: Omit<WorkshopCapacityQueryDto, 'siteId'>,
  ): Promise<WorkshopCapacityWeekDto> {
    if (query.weekStart !== undefined && !isValidIsoDate(query.weekStart)) {
      throw new BadRequestException('weekStart must be a real calendar date');
    }

    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const settings = await this.settingsService.getSettingsForSite(
      tenantId,
      siteId,
    );
    const timezone = settings.timezone;
    const today = formatLocalDate(new Date(), timezone);
    if (
      query.weekStart !== undefined &&
      !isWithinWorkshopDateRange(query.weekStart, today)
    ) {
      throw new BadRequestException({
        code: WORKSHOP_DATE_OUT_OF_RANGE,
        message: 'weekStart is outside the allowed range',
      });
    }
    const weekStart =
      query.weekStart === undefined
        ? upcomingIsoMonday(today)
        : isoMondayOnOrBefore(query.weekStart);
    const dates = Array.from({ length: CAPACITY_DAY_COUNT }, (_, index) =>
      addIsoDays(weekStart, index),
    );
    const from = localMidnightUtc(timezone, weekStart);
    const to = localMidnightUtc(
      timezone,
      addIsoDays(weekStart, CAPACITY_DAY_COUNT),
    );

    // Earlier starts are only needed when the week shows today: toCapacityOrderRow
    // carries them over to it; other weeks keep the lower bound.
    const plannedStartFilter = dates.includes(today)
      ? { lt: to }
      : { gte: from, lt: to };

    const completionDays = await loadCompletionDays(this.prisma, {
      tenantId,
      siteId,
      from,
      to,
      timezone,
    });
    // Multi-day orders that began earlier and still run into the week.
    const runningIntoWeek = {
      scheduled_start_at: { lt: from },
      scheduled_end_at: { gt: from },
    };

    const [bays, holidays, orders, holds] = await Promise.all([
      this.prisma.bay.findMany({
        where: { tenant_id: tenantId, site_id: siteId, is_active: true },
        orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          kind: true,
          sort_order: true,
          is_active: true,
        },
      }),
      this.prisma.workshopHoliday.findMany({
        where: { tenant_id: tenantId, site_id: siteId },
      }),
      this.prisma.workshopOrder.findMany({
        where: {
          tenant_id: tenantId,
          site_id: siteId,
          OR: [
            {
              status: { in: ACTIVE_STATUSES },
              OR: [
                { scheduled_start_at: plannedStartFilter },
                runningIntoWeek,
                { scheduled_start_at: null, status: { in: ON_FLOOR_STATUSES } },
              ],
            },
            // AUT-3827: finished work stays on its days; the ids cover walk-ins
            // and overdue orders finished in the shown week.
            {
              status: { in: FINISHED_CAPACITY_STATUSES },
              OR: [
                { scheduled_start_at: { gte: from, lt: to } },
                runningIntoWeek,
                { id: { in: [...completionDays.keys()] } },
              ],
            },
          ],
        },
        select: {
          id: true,
          order_number: true,
          status: true,
          bay_id: true,
          mechanic_id: true,
          scheduled_start_at: true,
          scheduled_end_at: true,
          vehicle: { select: { plate: true, make: true, model: true } },
          customer: {
            select: { first_name: true, last_name: true, company_name: true },
          },
          mechanic: { select: { name: true } },
          tasks: {
            where: { tenant_id: tenantId },
            orderBy: { createdAt: 'asc' },
            select: {
              title: true,
              mechanic_id: true,
              mechanic: { select: { name: true } },
              line_items: {
                where: {
                  tenant_id: tenantId,
                  type: WorkshopLineItemType.LABOR,
                },
                select: { quantity: true },
              },
            },
          },
        },
      }),
      // Same source as planner and MCP (AUT-2515). Requester names follow online_booking.request.read.
      findOccupyingHolds(this.prisma, {
        tenantId,
        siteId,
        now: new Date(),
        overlapping: { from, to },
      }),
    ]);

    const dayInputs = dates.map((date) => ({
      date,
      hours: effectiveHours(date, holidays, settings.openingHours),
    }));
    const week = {
      timezone,
      today,
      dates,
      hoursFor: (date: string) =>
        effectiveHours(date, holidays, settings.openingHours),
    };
    const mayReadNames = legacyAccessOfRole(
      this.tenantContext.getAuthenticatedUser()?.role,
    ).permissions.has('online_booking.request.read');
    const orderRows = [
      ...orders.map((order) => ({
        ...order,
        completedOn: completionDays.get(order.id) ?? null,
      })),
      ...holds.map((hold) =>
        holdToCapacitySource({
          ...hold,
          customerName: mayReadNames ? hold.customerName : null,
        }),
      ),
    ].flatMap((order) => toCapacityOrderRows(order, week));
    // Orders on a deactivated bay keep their own (inactive) row: never lost.
    const knownBayIds = new Set(bays.map((bay) => bay.id));
    const retiredBayIds = [
      ...new Set(
        orderRows
          .map((row) => row.bayId)
          .filter((id): id is string => id !== null && !knownBayIds.has(id)),
      ),
    ];
    const retiredBays = retiredBayIds.length
      ? await this.prisma.bay.findMany({
          where: {
            tenant_id: tenantId,
            site_id: siteId,
            id: { in: retiredBayIds },
          },
          select: {
            id: true,
            name: true,
            kind: true,
            sort_order: true,
            is_active: true,
          },
        })
      : [];
    const allBays = [...bays, ...retiredBays].sort(
      (a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name),
    );

    // Mechanic figures follow the task's mechanic; bays and days stay per order.
    const mechanicRows = splitRowsByMechanic(orderRows);
    const mechanics = await this.loadMechanics({
      tenantId,
      siteId,
      dates,
      orderMechanicIds: [
        ...new Set(
          mechanicRows
            .map((row) => row.mechanicId)
            .filter((id): id is string => id !== null),
        ),
      ],
    });

    const staffing = buildCapacityStaffing({
      mechanics,
      days: dayInputs,
      siteId,
    });

    return {
      timezone,
      today,
      weekStart,
      days: buildCapacityDays(dayInputs, orderRows, bays.length, staffing),
      totals: buildCapacityTotals(
        dayInputs,
        orderRows,
        bays.length,
        today,
        staffing,
      ),
      bays: buildCapacityBays({
        bays: allBays.map((bay) => ({
          id: bay.id,
          name: bay.name,
          kind: bay.kind,
          sortOrder: bay.sort_order,
          isActive: bay.is_active,
        })),
        days: dayInputs,
        orders: orderRows,
      }),
      unassigned: buildUnassignedCells({ days: dayInputs, orders: orderRows }),
      mechanics: buildCapacityMechanics({
        mechanics,
        days: dayInputs,
        orders: mechanicRows,
        siteId,
      }),
      unassignedMechanic: buildUnassignedCells({
        days: dayInputs,
        orders: mechanicRows,
        by: 'mechanic',
      }),
    };
  }

  /**
   * Active mechanics working at the site, plus every mechanic that carries an
   * order in the week (also deactivated ones: their orders are never lost).
   */
  private async loadMechanics(input: {
    tenantId: string;
    siteId: string;
    dates: string[];
    orderMechanicIds: string[];
  }): Promise<CapacityMechanicInput[]> {
    const { tenantId, siteId, dates, orderMechanicIds } = input;
    const employees = await this.prisma.employee.findMany({
      where: {
        tenant_id: tenantId,
        OR: [
          { role: EmployeeRole.MECHANIC, is_active: true },
          { id: { in: orderMechanicIds } },
        ],
      },
      orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        is_active: true,
        role: true,
        workSchedules: {
          where: { tenant_id: tenantId },
          select: {
            effective_from: true,
            site_id: true,
            days: {
              where: { tenant_id: tenantId },
              select: {
                weekday: true,
                is_working: true,
                start_time: true,
                end_time: true,
                break_minutes: true,
              },
            },
          },
        },
      },
    });
    const withSchedules = employees.map((employee) => ({
      id: employee.id,
      name: employee.name,
      isActive: employee.is_active && employee.role === EmployeeRole.MECHANIC,
      schedules: employee.workSchedules.map((schedule) => ({
        effectiveFrom: formatUtcDate(schedule.effective_from),
        siteId: schedule.site_id,
        days: schedule.days,
      })),
    }));
    const shown = withSchedules.filter(
      (mechanic) =>
        orderMechanicIds.includes(mechanic.id) ||
        dates.some((date) => worksAtSiteOn(mechanic.schedules, date, siteId)),
    );
    const leaves = shown.length
      ? await this.prisma.leaveRequest.findMany({
          where: {
            tenant_id: tenantId,
            employee_id: { in: shown.map((mechanic) => mechanic.id) },
            status: LeaveRequestStatus.BOOKED,
            start_on: {
              lte: new Date(`${dates[dates.length - 1]}T00:00:00.000Z`),
            },
            end_on: { gte: new Date(`${dates[0]}T00:00:00.000Z`) },
          },
          select: {
            employee_id: true,
            start_on: true,
            end_on: true,
            day_part: true,
          },
        })
      : [];
    return shown.map((mechanic) => ({
      ...mechanic,
      leaves: leaves
        .filter((leave) => leave.employee_id === mechanic.id)
        .map((leave) => ({
          startOn: formatUtcDate(leave.start_on),
          endOn: formatUtcDate(leave.end_on),
          dayPart: leave.day_part,
        })),
    }));
  }
}

function localMidnightUtc(timeZone: string, isoDate: string): Date {
  const { year, month, day } = parseLocalDate(isoDate);
  return zonedWallClockToUtc(timeZone, year, month, day, 0, 0);
}
