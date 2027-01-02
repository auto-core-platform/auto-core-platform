import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { WorkshopLineItemType } from '@prisma/client';
import { runWithExplicitSite } from '../common/services/explicit-site.storage.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  WorkshopCapacityQueryDto,
  WorkshopCapacityWeekDto,
} from './dto/workshop-capacity.dto.js';
import {
  buildCapacityBays,
  buildCapacityDays,
  buildCapacityTotals,
  buildOpenFromThisWeek,
  buildUnassignedCells,
  capDayFree,
  CAPACITY_DAY_COUNT,
  holdToCapacitySource,
  needsEarlierStarts,
  splitRowsByMechanic,
  toCapacityOrderRows,
} from './workshop-capacity.helpers.js';
import { dayAhead } from './workshop-capacity.ahead.js';
import { loadCompletionDays } from './workshop-capacity.finished.js';
import {
  buildCapacityMechanics,
  buildCapacityStaffing,
} from './workshop-capacity.mechanics.js';
import { withBayOccupancy } from './workshop-capacity.occupancy.js';
import {
  capacityOrderFilter,
  loadCapacityMechanics,
} from './workshop-capacity.queries.js';
import { legacyAccessOfRole } from '../permissions/permission-resolver.js';
import { findOccupyingHolds } from './workshop-booking-holds.js';
import { effectiveHours } from './workshop-planner.hours.js';
import {
  addIsoDays,
  formatLocalDate,
  isoMondayOnOrBefore,
  isValidIsoDate,
  isWithinWorkshopDateRange,
  parseLocalDate,
  upcomingIsoMonday,
  zonedWallClockToUtc,
} from './workshop-planner.time.js';
import { WORKSHOP_DATE_OUT_OF_RANGE } from './workshop-board-handover.helpers.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';
import { WORKSHOP_TASK_ORDER } from './workshop-line-item-order.js';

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
    const now = new Date();
    const today = formatLocalDate(now, timezone);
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

    const completionDays = await loadCompletionDays(this.prisma, {
      tenantId,
      siteId,
      from,
      to,
      timezone,
    });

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
          ...capacityOrderFilter(
            { from, to },
            needsEarlierStarts(dates, today),
            [...completionDays.keys()],
          ),
        },
        select: {
          id: true,
          order_number: true,
          status: true,
          bay_id: true,
          mechanic_id: true,
          scheduled_start_at: true,
          scheduled_end_at: true,
          car_with_customer_since: true,
          reschedule_notice_from_start_at: true,
          vehicle: { select: { plate: true, make: true, model: true } },
          customer: {
            select: { first_name: true, last_name: true, company_name: true },
          },
          mechanic: { select: { name: true } },
          tasks: {
            where: { tenant_id: tenantId },
            orderBy: WORKSHOP_TASK_ORDER,
            select: {
              title: true,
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
      // Same source as planner and MCP (AUT-2515). Requester names follow online_booking.request.read.
      findOccupyingHolds(this.prisma, {
        tenantId,
        siteId,
        now,
        overlapping: { from, to },
      }),
    ]);

    const dayInputs = dates.map((date) => {
      const hours = effectiveHours(date, holidays, settings.openingHours);
      const ahead =
        date === today ? dayAhead({ timezone, date, hours, now }) : undefined;
      return { date, hours, ahead };
    });
    const week = {
      timezone,
      today,
      dates,
      hoursFor: (date: string) =>
        effectiveHours(date, holidays, settings.openingHours),
    };
    const mayReadNames =
      legacyAccessOfRole(
        this.tenantContext.getAuthenticatedUser()?.role,
      ).permissions.has('online_booking.request.read') ||
      // AUT-4919: a custom role has no role name.
      TenantContextStorage.getCustomRolePermissions().has(
        'online_booking.request.read',
      );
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
    ].flatMap((order) =>
      withBayOccupancy(toCapacityOrderRows(order, week), order, week, now),
    );
    const { countedRows, openFromThisWeek } = buildOpenFromThisWeek(
      orders,
      week,
    );
    // AUT-3826: still-open cars load the day totals only, no bay or mechanic cell.
    const totalRows = [...orderRows, ...countedRows];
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
    const mechanics = await loadCapacityMechanics(this.prisma, {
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
    const bayRows = buildCapacityBays({
      bays: allBays.map((bay) => ({
        id: bay.id,
        name: bay.name,
        kind: bay.kind,
        sortOrder: bay.sort_order,
        isActive: bay.is_active,
      })),
      days: dayInputs,
      orders: orderRows,
    });
    const poolDays = capDayFree(dayInputs, bayRows, totalRows, staffing);

    return {
      timezone,
      today,
      weekStart,
      openFromThisWeek,
      days: buildCapacityDays(poolDays, totalRows, bays.length, staffing),
      totals: buildCapacityTotals(
        poolDays,
        totalRows,
        bays.length,
        today,
        staffing,
      ),
      bays: bayRows,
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
}

function localMidnightUtc(timeZone: string, isoDate: string): Date {
  const { year, month, day } = parseLocalDate(isoDate);
  return zonedWallClockToUtc(timeZone, year, month, day, 0, 0);
}
