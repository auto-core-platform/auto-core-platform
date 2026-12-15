import { Injectable, OnModuleInit } from '@nestjs/common';
import { AuditLogAction, LeaveType } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  ACTIVE_LEAVE_STATUSES,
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
 * Leave has no site column: all tenant bookings are charged with the holidays
 * of the importing user's authorized sites, like the booking path does.
 * Handlers register through WorkshopHolidayChangeHooks on module init; in
 * contexts without HrModule the hook is simply absent.
 */
@Injectable()
export class HrLeaveRecalcService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly workdayService: HrWorkdayService,
    private readonly audit: AuditService,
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
   * charged 0 minutes. Every change is audited in the same transaction as
   * the update; a failing booking is counted as skipped, not fatal.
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

    for (const leave of leaves) {
      let next: number;
      try {
        next = this.workdayService.sumChargeable(
          enumerateIsoDates(
            formatUtcDateOnly(leave.start_on),
            formatUtcDateOnly(leave.end_on),
          ),
          schedules.get(leave.employee_id) ?? [],
          calendar.openingHours,
          calendar.holidays,
        ).minutes;
        if (next === leave.minutes_charged) continue;
        await this.persist(tenantId, leave.id, leave.minutes_charged, next);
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
    before: number,
    after: number,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.leaveRequest.updateMany({
        where: { id: leaveId, tenant_id: tenantId },
        data: { minutes_charged: after },
      });
      await this.audit.recordTenantMutation(
        {
          entityType: 'LeaveRequest',
          entityId: leaveId,
          action: AuditLogAction.UPDATE,
          source: 'HOLIDAY_RECALC',
          before: { minutes_charged: before },
          after: { minutes_charged: after },
        },
        tx,
      );
    });
  }
}
