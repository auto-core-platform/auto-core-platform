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
import { HrWorkdayService } from './hr-workday.service.js';

export interface LeaveRecalcResult {
  recalculatedLeaves: number;
  refundedMinutes: number;
}

/** Re-charges active vacation bookings after holidays changed (AUT-2393). */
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
   * bookings stay untouched; every change is written to the audit log.
   * Ranges that would drop to zero chargeable minutes are left as booked.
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

    let recalculatedLeaves = 0;
    let refundedMinutes = 0;
    for (const leave of leaves) {
      const next = await this.workdayService.countChargeableMinutes(
        tenantId,
        leave.employee_id,
        formatUtcDateOnly(leave.start_on),
        formatUtcDateOnly(leave.end_on),
        calendar.timezone,
        calendar.openingHours,
        calendar.holidays,
      );
      if (next === 0 || next === leave.minutes_charged) continue;
      await this.prisma.leaveRequest.updateMany({
        where: { id: leave.id, tenant_id: tenantId },
        data: { minutes_charged: next },
      });
      await this.audit.recordTenantMutation({
        entityType: 'LeaveRequest',
        entityId: leave.id,
        action: AuditLogAction.UPDATE,
        source: 'HOLIDAY_RECALC',
        before: { minutes_charged: leave.minutes_charged },
        after: { minutes_charged: next },
      });
      recalculatedLeaves += 1;
      refundedMinutes += leave.minutes_charged - next;
    }
    return { recalculatedLeaves, refundedMinutes };
  }
}
