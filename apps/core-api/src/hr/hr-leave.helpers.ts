import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { LeaveDayPart, LeaveType } from '@prisma/client';
import type {
  EmployeeRole,
  LeaveRequest,
  LeaveRequestStatus,
  Prisma,
} from '@prisma/client';
import type { LeaveRequestResponseDto } from './dto/hr-leave.dto.js';
import {
  leaveEntitlementMonths,
  type LeaveCountry,
} from './hr-leave.entitlement.js';

export interface ValidatedDateRange {
  startOnStr: string;
  endOnStr: string;
  year: number;
  startOnDate: Date;
  endOnDate: Date;
}

export interface CreateLeaveBookingInput {
  tenantId: string;
  employeeId: string;
  annualLeaveMinutes: number;
  hiredOn?: Date | null;
  startOnStr: string;
  endOnStr: string;
  note?: string;
  dayPart?: LeaveDayPart;
  leaveType: LeaveType;
  createdByUserId?: string | null;
  status?: LeaveRequestStatus;
}

export interface LeaveBalanceAdjustmentInput {
  tenantId: string;
  employeeId: string;
  year: number;
  currentYear: number;
  allowanceMinutes?: number;
  carryoverMinutes?: number;
  hiredOn?: Date | null;
}

export function toUtcDateOnly(isoDate: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) {
    throw new BadRequestException('Date must be formatted as YYYY-MM-DD');
  }
  return new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00.000Z`);
}

export function formatUtcDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Warning flag on a balance write that leaves a negative remainder. */
export const LEAVE_BALANCE_NEGATIVE = 'LEAVE_BALANCE_NEGATIVE';

/** Leave booking rule codes. The web app maps each to DE/EN copy in errors:codes. */
export const LEAVE_ERROR_CODES = {
  END_BEFORE_START: 'LEAVE_END_BEFORE_START',
  SPANS_TWO_YEARS: 'LEAVE_SPANS_TWO_YEARS',
  NO_WORKDAYS: 'LEAVE_NO_WORKDAYS',
  START_IN_PAST: 'LEAVE_START_IN_PAST',
  OVERLAP: 'LEAVE_OVERLAP',
  INSUFFICIENT_BALANCE: 'LEAVE_INSUFFICIENT_BALANCE',
  BEFORE_HIRE_DATE: 'LEAVE_BEFORE_HIRE_DATE',
  NOT_PENDING: 'LEAVE_NOT_PENDING',
  REJECT_REASON_REQUIRED: 'LEAVE_REJECT_REASON_REQUIRED',
  NO_WORK_SCHEDULE: 'LEAVE_NO_WORK_SCHEDULE',
  CANCELLED_NOT_EDITABLE: 'LEAVE_CANCELLED_NOT_EDITABLE',
  SICK_NO_VACATION: 'LEAVE_SICK_NO_VACATION',
  SICK_UNDO_NOT_POSSIBLE: 'LEAVE_SICK_UNDO_NOT_POSSIBLE',
  CANCEL_OFFICE_ONLY: 'LEAVE_CANCEL_OFFICE_ONLY',
} as const;

/**
 * Serializes leave bookings, balance edits and schedule conversions per employee: the no-op write takes the row
 * lock of the employee, which is held until the surrounding transaction ends. Take it before the reads it protects.
 */
export async function lockEmployeeForLeave(
  tx: Prisma.TransactionClient,
  tenantId: string,
  employeeId: string,
): Promise<void> {
  const locked = await tx.employee.updateMany({
    where: { id: employeeId, tenant_id: tenantId },
    data: { updatedAt: new Date() },
  });
  if (locked.count === 0) {
    throw new NotFoundException(`Employee ${employeeId} not found`);
  }
}

/** Takes the leave lock, then reads the annual allowance: a schedule conversion may just have rescaled it. */
export async function lockAnnualLeaveMinutes(
  tx: Prisma.TransactionClient,
  tenantId: string,
  employeeId: string,
): Promise<number> {
  await lockEmployeeForLeave(tx, tenantId, employeeId);
  const employee = await tx.employee.findFirstOrThrow({
    where: { id: employeeId, tenant_id: tenantId },
    select: { annual_leave_minutes: true },
  });
  return employee.annual_leave_minutes;
}

/**
 * Change of the current year's stored allowance when the annual allowance is edited. After a schedule conversion
 * the stored value also carries leave booked at the old workday, so only the difference may be applied.
 * `previousAnnualMinutes` must come from `lockAnnualLeaveMinutes` in the same transaction.
 */
export function currentYearAllowanceChange(
  previousAnnualMinutes: number,
  annualMinutes: number,
): { increment: number } {
  return { increment: annualMinutes - previousAnnualMinutes };
}

/** Half days exist for single-day bookings only; a range is always charged in full. */
export function resolveDayPart(
  dayPart: LeaveDayPart | undefined,
  startOnStr: string,
  endOnStr: string,
): LeaveDayPart {
  return startOnStr === endOnStr && dayPart ? dayPart : LeaveDayPart.FULL;
}

/** Morning and afternoon charge half of the day's scheduled minutes. */
export function applyDayPart(minutes: number, dayPart: LeaveDayPart): number {
  return dayPart === LeaveDayPart.FULL ? minutes : Math.round(minutes / 2);
}

export function validateDateRange(
  startOnStr: string,
  endOnStr: string,
): ValidatedDateRange {
  if (endOnStr < startOnStr) {
    throw new BadRequestException({
      code: LEAVE_ERROR_CODES.END_BEFORE_START,
      message: 'endOn must be on or after startOn',
    });
  }

  const startYear = startOnStr.slice(0, 4);
  const endYear = endOnStr.slice(0, 4);
  if (startYear !== endYear) {
    throw new BadRequestException({
      code: LEAVE_ERROR_CODES.SPANS_TWO_YEARS,
      message: 'Leave booking cannot span two calendar years',
    });
  }

  return {
    startOnStr,
    endOnStr,
    year: Number(startYear),
    startOnDate: toUtcDateOnly(startOnStr),
    endOnDate: toUtcDateOnly(endOnStr),
  };
}

/**
 * Validates the range and splits it at each year boundary, so a booking over
 * New Year becomes one part per calendar year (each charged to its own balance).
 */
export function splitDateRangeByYear(
  startOnStr: string,
  endOnStr: string,
): ValidatedDateRange[] {
  if (endOnStr < startOnStr) {
    throw new BadRequestException({
      code: LEAVE_ERROR_CODES.END_BEFORE_START,
      message: 'endOn must be on or after startOn',
    });
  }
  const startYear = Number(startOnStr.slice(0, 4));
  const endYear = Number(endOnStr.slice(0, 4));
  const parts: ValidatedDateRange[] = [];
  for (let year = startYear; year <= endYear; year += 1) {
    parts.push(
      validateDateRange(
        year === startYear ? startOnStr : `${year}-01-01`,
        year === endYear ? endOnStr : `${year}-12-31`,
      ),
    );
  }
  return parts;
}

export function validateLeaveTransition(
  currentStatus: LeaveRequestStatus,
  action: 'update' | 'cancel' = 'update',
): void {
  if (currentStatus === 'CANCELLED' && action === 'update') {
    throw new BadRequestException({
      code: LEAVE_ERROR_CODES.CANCELLED_NOT_EDITABLE,
      message: 'Cannot edit a cancelled leave request',
    });
  }
  if (currentStatus === 'REJECTED' && action === 'update') {
    throw new BadRequestException('Cannot edit a closed leave request');
  }
}

export function calculateRemainingLeaveMinutes(
  allowanceMinutes: number,
  carryoverMinutes: number,
  bookedMinutes: number,
): number {
  return allowanceMinutes + carryoverMinutes - bookedMinutes;
}

/**
 * Annual allowance by hire date and leave law (see `leaveEntitlementMonths`): none before the hire year, full or
 * pro rata in the hire year, full afterwards. Without a hire date the full allowance applies.
 */
export function entitledAllowanceMinutes(
  allowanceMinutes: number,
  hiredOn: Date | null | undefined,
  year: number,
  country: LeaveCountry,
): number {
  const months = leaveEntitlementMonths(hiredOn, year, country);
  return months === 12
    ? allowanceMinutes
    : Math.round((allowanceMinutes * months) / 12);
}

export function assertNotBeforeHireDate(
  hiredOn: Date | null | undefined,
  startOnStr: string,
): void {
  if (hiredOn && startOnStr < formatUtcDateOnly(hiredOn)) {
    throw new BadRequestException({
      code: LEAVE_ERROR_CODES.BEFORE_HIRE_DATE,
      message: 'Leave cannot start before the hire date',
      hiredOn: formatUtcDateOnly(hiredOn),
    });
  }
}

/** Only VACATION is deducted from the leave balance. */
export function deductsFromBalance(leaveType: LeaveType): boolean {
  return leaveType === LeaveType.VACATION;
}

/** Only vacation can be self-booked; every other type was entered by the office and stays its record. */
export function assertSelfCancellableType(leaveType: LeaveType): void {
  if (leaveType !== LeaveType.VACATION) {
    throw new ForbiddenException({
      code: LEAVE_ERROR_CODES.CANCEL_OFFICE_ONLY,
      message: 'Only the office can cancel this absence',
    });
  }
}

/**
 * The kind of absence is private (sick leave is health data). With `maskColleague` (a foreign booking in the team
 * list for roles without leave-management rights) every type reads "ABSENT", so masking cannot give one away.
 * Notes, reasons and the creator are removed too (a self-booking is always vacation).
 * The charged minutes go as well: for a single day they are the colleague's scheduled working time (AUT-3057).
 */
export function toLeaveRequestDto(
  booking: LeaveRequest & {
    employee?: { id: string; name: string; role: EmployeeRole };
  },
  options: { maskColleague?: boolean } = {},
): LeaveRequestResponseDto {
  const masked = options.maskColleague === true;
  return {
    id: booking.id,
    employeeId: booking.employee_id,
    startOn: formatUtcDateOnly(booking.start_on),
    endOn: formatUtcDateOnly(booking.end_on),
    status: booking.status,
    leaveType: masked ? 'ABSENT' : booking.leave_type,
    minutesCharged: masked ? null : booking.minutes_charged,
    dayPart: booking.day_part,
    note: masked ? null : booking.note,
    cancelReason: masked ? null : booking.cancel_reason,
    rejectReason: masked ? null : booking.reject_reason,
    createdByUserId: masked ? null : booking.created_by_user_id,
    ...(booking.employee && {
      employee: {
        id: booking.employee.id,
        name: booking.employee.name,
        role: booking.employee.role,
      },
    }),
    createdAt: booking.createdAt,
    updatedAt: booking.updatedAt,
  };
}

/** Minutes as hours with at most one decimal, for client-facing error params. */
export function minutesToHours(minutes: number): string {
  return String(Math.round((minutes / 60) * 10) / 10);
}

/** The optional cancel reason, trimmed; blank means none. */
export function normalizeCancelReason(dto?: {
  reason?: string;
}): string | null {
  return dto?.reason?.trim() || null;
}

/** Statuses that occupy the calendar and the balance (open requests reserve it). */
export const ACTIVE_LEAVE_STATUSES: LeaveRequestStatus[] = [
  'BOOKED',
  'REQUESTED',
];
