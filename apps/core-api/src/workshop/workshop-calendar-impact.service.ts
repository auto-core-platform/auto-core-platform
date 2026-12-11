import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { WorkshopOrderStatus } from '@prisma/client';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CalendarImpactHolidayDto,
  CalendarImpactRequestDto,
  CalendarImpactResponseDto,
} from './dto/workshop-calendar-impact.dto.js';
import {
  findCalendarConflicts,
  type CalendarSnapshot,
  type ScheduledOrderRow,
} from './workshop-calendar-impact.helpers.js';
import { toUtcDateOnly } from './workshop-holiday.service.js';
import { isOpenWindowValid } from './workshop-hours.defaults.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';

const MAX_LISTED_CONFLICTS = 50;
const MAX_SCANNED_ORDERS = 2000;

type HolidayWithId = CalendarSnapshot['holidays'][number] & { id: string };

/**
 * Read-only impact check (AUT-2137): which booked appointments of the active
 * site would a holiday or opening-hours change put on a closed day or outside
 * the opening window. Nothing is written.
 */
@Injectable()
export class WorkshopCalendarImpactService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly settingsService: WorkshopSettingsService,
  ) {}

  async check(
    dto: CalendarImpactRequestDto,
  ): Promise<CalendarImpactResponseDto> {
    this.assertTenantAdminAccess();
    if (!dto.holiday && !dto.openingHours) {
      throw new BadRequestException('holiday or openingHours is required');
    }
    if (dto.holiday) {
      this.assertHolidayWindow(dto.holiday);
    }

    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const settings = await this.settingsService.getSettingsForSite(
      tenantId,
      siteId,
    );
    const holidays = await this.prisma.workshopHoliday.findMany({
      where: { tenant_id: tenantId, site_id: siteId },
    });
    const orders = await this.prisma.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        status: WorkshopOrderStatus.SCHEDULED,
        scheduled_start_at: { gte: new Date() },
        scheduled_end_at: { not: null },
      },
      select: {
        id: true,
        order_number: true,
        scheduled_start_at: true,
        scheduled_end_at: true,
        customer: {
          select: { first_name: true, last_name: true, company_name: true },
        },
      },
      orderBy: { scheduled_start_at: 'asc' },
      take: MAX_SCANNED_ORDERS,
    });

    const current: CalendarSnapshot = {
      holidays,
      openings: settings.openingHours,
    };
    const next: CalendarSnapshot = {
      holidays: dto.holiday
        ? this.withHoliday(holidays, dto.holiday)
        : holidays,
      openings: dto.openingHours
        ? dto.openingHours.map((hour) => ({
            weekday: hour.weekday,
            is_closed: hour.isClosed,
            open_time: hour.openTime,
            close_time: hour.closeTime,
            break_start: hour.isClosed ? null : (hour.breakStart ?? null),
            break_end: hour.isClosed ? null : (hour.breakEnd ?? null),
          }))
        : settings.openingHours,
    };

    const scheduled: ScheduledOrderRow[] = [];
    for (const order of orders) {
      if (order.scheduled_start_at && order.scheduled_end_at) {
        scheduled.push({
          ...order,
          scheduled_start_at: order.scheduled_start_at,
          scheduled_end_at: order.scheduled_end_at,
        });
      }
    }
    const conflicts = findCalendarConflicts(
      scheduled,
      settings.timezone,
      current,
      next,
    );
    return {
      total: conflicts.length,
      conflicts: conflicts.slice(0, MAX_LISTED_CONFLICTS),
    };
  }

  private withHoliday(
    existing: HolidayWithId[],
    dto: CalendarImpactHolidayDto,
  ): CalendarSnapshot['holidays'] {
    const isClosed = dto.isClosed ?? true;
    return [
      ...existing.filter((row) => row.id !== dto.holidayId),
      {
        name: '',
        observed_on: toUtcDateOnly(dto.observedOn.slice(0, 10)),
        repeats_annually: dto.repeatsAnnually ?? false,
        is_closed: isClosed,
        open_time: isClosed ? null : (dto.openTime ?? null),
        close_time: isClosed ? null : (dto.closeTime ?? null),
      },
    ];
  }

  private assertHolidayWindow(dto: CalendarImpactHolidayDto): void {
    if (dto.isClosed ?? true) {
      return;
    }
    if (
      !dto.openTime ||
      !dto.closeTime ||
      !isOpenWindowValid(dto.openTime, dto.closeTime)
    ) {
      throw new BadRequestException(
        'Short holidays require openTime and closeTime with closeTime after openTime',
      );
    }
  }

  private assertTenantAdminAccess(): void {
    const user = this.tenantContext.getAuthenticatedUser();
    if (!user || (user.role !== 'ADMIN' && user.role !== 'OWNER')) {
      throw new ForbiddenException('Tenant admin access is required.');
    }
  }
}
