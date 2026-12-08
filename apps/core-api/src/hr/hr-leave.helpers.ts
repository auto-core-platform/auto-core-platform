import { BadRequestException } from '@nestjs/common';
import type {
  EmployeeRole,
  LeaveRequest,
  LeaveRequestStatus,
} from '@prisma/client';
import type { LeaveRequestResponseDto } from './dto/hr-leave.dto.js';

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
  startOnStr: string;
  endOnStr: string;
  note?: string;
  createdByUserId?: string | null;
}

export interface LeaveBalanceAdjustmentInput {
  tenantId: string;
  employeeId: string;
  year: number;
  currentYear: number;
  allowanceMinutes?: number;
  carryoverMinutes?: number;
  defaultAllowanceMinutes: number;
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

/** Leave booking rule codes. The web app maps each to DE/EN copy in errors:codes. */
export const LEAVE_ERROR_CODES = {
  END_BEFORE_START: 'LEAVE_END_BEFORE_START',
  SPANS_TWO_YEARS: 'LEAVE_SPANS_TWO_YEARS',
  NO_WORKDAYS: 'LEAVE_NO_WORKDAYS',
  OVERLAP: 'LEAVE_OVERLAP',
  INSUFFICIENT_BALANCE: 'LEAVE_INSUFFICIENT_BALANCE',
} as const;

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
    throw new BadRequestException('Cannot edit a cancelled leave request');
  }
}

export function calculateRemainingLeaveMinutes(
  allowanceMinutes: number,
  carryoverMinutes: number,
  bookedMinutes: number,
): number {
  return allowanceMinutes + carryoverMinutes - bookedMinutes;
}

export function toLeaveRequestDto(
  booking: LeaveRequest & {
    employee?: { id: string; name: string; role: EmployeeRole };
  },
): LeaveRequestResponseDto {
  return {
    id: booking.id,
    employeeId: booking.employee_id,
    startOn: formatUtcDateOnly(booking.start_on),
    endOn: formatUtcDateOnly(booking.end_on),
    status: booking.status,
    minutesCharged: booking.minutes_charged,
    note: booking.note,
    createdByUserId: booking.created_by_user_id,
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
