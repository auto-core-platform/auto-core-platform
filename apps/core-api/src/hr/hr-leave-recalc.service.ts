import { Injectable, OnModuleInit } from '@nestjs/common';
import { LeaveType } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  ACTIVE_LEAVE_STATUSES,
  applyDayPart,
  formatUtcDateOnly,
} from './hr-leave.helpers.js';
import { WorkshopHolidayChangeHooks } from '../workshop/workshop-holiday-change-hooks.js';
import { enumerateIsoDates, HrWorkdayService } from './hr-workday.service.js';

export interface LeaveRecalcResult {
  recalculatedLeaves: number;
  /** Net minutes given back to balances (negative: charged more). */
  refundedMinutes: number;
  /** Bookings that could not be re-charged (e.g. no work schedule). */
  skippedLeaves: number;
}

/**
 * Re-charges active vacation bookings after holidays changed (AUT-2393).
 * Each booking is charged with the opening hours and holidays of the site
 * on the employee's work schedule for each date (AUT-3081).
 * Handlers register through WorkshopHolidayChangeHooks on module init; in
 * contexts without HrModule the hook is simply absent.
 */
@Injectable()
export class HrLeaveRecalcService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly workdayService: HrWorkdayService,
    private readonly holidayHooks: WorkshopHolidayChangeHooks,
  ) {}

  onModuleInit(): void {
    this.holidayHooks.register((from, to) =>
      this.recalculateActiveLeaves(from, to),
    );
  }

  /**
   * Recalculates minutes_charged of REQUESTED/BOOKED vacation overlapping
   * [from, to] (YYYY-MM-DD; open-ended when omitted). Cancelled and rejected
   * bookings stay untouched. A booking that now contains only holidays is
   * charged 0 minutes. The tenant Prisma extension audits every update
   * (before/after diff, actor, request id); a failing booking is counted as
   * skipped, not fatal.
   */
  async recalculateActiveLeaves(
    from?: string,
    to?: string,
  ): Promise<LeaveRecalcResult> {
    const tenantId = await this.tenantContext.getTenantId();
    const calendar = await this.workdayService.loadTenantCalendar(tenantId);
    const leaves = await this.prisma.leaveRequest.findMany({
      where: {
        tenant_id: tenantId,
        status: { in: ACTIVE_LEAVE_STATUSES },
        leave_type: LeaveType.VACATION,
        ...(to ? { start_on: { lte: new Date(`${to}T00:00:00.000Z`) } } : {}),
        ...(from ? { end_on: { gte: new Date(`${from}T00:00:00.000Z`) } } : {}),
      },
    });
    const result: LeaveRecalcResult = {
      recalculatedLeaves: 0,
      refundedMinutes: 0,
      skippedLeaves: 0,
    };
    if (leaves.length === 0) return result;

    const lastEnd = leaves
      .map((leave) => formatUtcDateOnly(leave.end_on))
      .sort()
      .at(-1) as string;
    const schedules = await this.workdayService.loadSchedulesByEmployee(
      tenantId,
      [...new Set(leaves.map((leave) => leave.employee_id))],
      lastEnd,
    );
    const siteCalendars = await this.workdayService.loadSiteCalendars(
      tenantId,
      [...schedules.values()]
        .flat()
        .map((schedule) => schedule.site_id)
        .filter((siteId): siteId is string => Boolean(siteId)),
    );

    for (const leave of leaves) {
      let next: number;
      try {
        next = applyDayPart(
          this.workdayService.sumChargeable(
            enumerateIsoDates(
              formatUtcDateOnly(leave.start_on),
              formatUtcDateOnly(leave.end_on),
            ),
            schedules.get(leave.employee_id) ?? [],
            calendar.openingHours,
            calendar.holidays,
            siteCalendars,
          ).minutes,
          leave.day_part,
        );
        if (next === leave.minutes_charged) continue;
        await this.persist(tenantId, leave.id, next);
      } catch {
        result.skippedLeaves += 1;
        continue;
      }
      result.recalculatedLeaves += 1;
      result.refundedMinutes += leave.minutes_charged - next;
    }
    return result;
  }

  private async persist(
    tenantId: string,
    leaveId: string,
    after: number,
  ): Promise<void> {
    await this.prisma.leaveRequest.updateMany({
      where: { id: leaveId, tenant_id: tenantId },
      data: { minutes_charged: after },
    });
  }
}
