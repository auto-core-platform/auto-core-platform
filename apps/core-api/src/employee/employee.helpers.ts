import { EmployeeRole, Prisma } from '@prisma/client';
import { isPlannable } from './employee-plannable.js';
import { UpdateEmployeeDto } from './dto/employee.dto.js';
import { employeeUserAlreadyLinked } from './employee-user-link.js';

export type EmployeeLeaveSummary = {
  remainingLeaveMinutes: number;
  entitledLeaveMinutes: number;
  carryoverMinutes: number;
  leaveBalanceYear: number;
  averageWorkdayMinutes: number;
  leaveCountry: 'AT' | 'DE';
  leaveEntitlementMonths: number;
  leaveRaiseMinutes: number | null;
  homeSiteId?: string | null;
  homeSiteName?: string | null;
};

export type EmployeeAccount = {
  email: string;
  displayName: string | null;
  isActive: boolean;
};

export function accountDisplayName(user: {
  firstName?: string | null;
  lastName?: string | null;
}): string | null {
  const name = [user.firstName, user.lastName]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(' ');
  return name || null;
}

export type RawEmployee = {
  id: string;
  name: string;
  role: EmployeeRole;
  plannable?: boolean | null;
  is_active: boolean;
  sort_order: number;
  user_id?: string | null;
  mother_language_code?: string | null;
  hired_on: Date | null;
  leave_service_from?: Date | null;
  annual_leave_minutes: number;
  createdAt: Date;
  updatedAt: Date;
};

export function toDateOnly(value: string): Date;
export function toDateOnly(value: null | undefined): null;
export function toDateOnly(value: string | null | undefined): Date | null;
export function toDateOnly(value: string | null | undefined): Date | null {
  if (!value) {
    return null;
  }
  return new Date(`${value}T00:00:00.000Z`);
}

export function handleEmployeeConflict(error: unknown): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  ) {
    throw employeeUserAlreadyLinked();
  }
  throw error;
}

export function buildEmployeeUpdateData(
  dto: UpdateEmployeeDto,
): Prisma.EmployeeUncheckedUpdateManyInput {
  return {
    ...(dto.name !== undefined && { name: dto.name.trim() }),
    ...(dto.role !== undefined && { role: dto.role }),
    ...(dto.isActive !== undefined && { is_active: dto.isActive }),
    ...(dto.sortOrder !== undefined && { sort_order: dto.sortOrder }),
    ...(dto.hiredOn !== undefined && {
      hired_on: toDateOnly(dto.hiredOn),
    }),
    ...(dto.leaveServiceFrom !== undefined && {
      leave_service_from: toDateOnly(dto.leaveServiceFrom),
    }),
    ...(dto.annualLeaveMinutes !== undefined && {
      annual_leave_minutes: dto.annualLeaveMinutes,
    }),
    ...(dto.userId !== undefined && { user_id: dto.userId }),
    ...(dto.motherLanguageCode !== undefined && {
      mother_language_code: dto.motherLanguageCode,
    }),
  };
}

export function mapEmployee(
  employee: RawEmployee,
  leaveSummary: EmployeeLeaveSummary,
  account?: EmployeeAccount,
) {
  return {
    id: employee.id,
    name: employee.name,
    role: employee.role,
    plannable: isPlannable(employee),
    isActive: employee.is_active,
    sortOrder: employee.sort_order,
    userId: employee.user_id ?? null,
    userEmail: account?.email ?? null,
    userDisplayName: account?.displayName ?? null,
    loginActive: account ? account.isActive : null,
    motherLanguageCode: employee.mother_language_code ?? null,
    hiredOn: employee.hired_on
      ? employee.hired_on.toISOString().slice(0, 10)
      : null,
    leaveServiceFrom: employee.leave_service_from
      ? employee.leave_service_from.toISOString().slice(0, 10)
      : null,
    homeSiteId: leaveSummary.homeSiteId ?? null,
    homeSiteName: leaveSummary.homeSiteName ?? null,
    leaveCountry: leaveSummary.leaveCountry,
    leaveEntitlementMonths: leaveSummary.leaveEntitlementMonths,
    leaveRaiseMinutes: leaveSummary.leaveRaiseMinutes,
    annualLeaveMinutes: employee.annual_leave_minutes,
    carryoverMinutes: leaveSummary.carryoverMinutes,
    leaveBalanceYear: leaveSummary.leaveBalanceYear,
    remainingLeaveMinutes: leaveSummary.remainingLeaveMinutes,
    entitledLeaveMinutes: leaveSummary.entitledLeaveMinutes,
    averageWorkdayMinutes: leaveSummary.averageWorkdayMinutes,
    createdAt: employee.createdAt,
    updatedAt: employee.updatedAt,
  };
}
