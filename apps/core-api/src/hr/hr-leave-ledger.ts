import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { MyLeaveReminderDto } from './dto/hr-leave-year-end.dto.js';
import {
  ACTIVE_LEAVE_STATUSES,
  entitledAllowanceMinutes,
  formatUtcDateOnly,
} from './hr-leave.helpers.js';
import type { LeaveCountry } from './hr-leave.entitlement.js';
import {
  balanceYearLots,
  consumeOldestFirst,
  type LeaveLot,
} from './hr-leave-lots.js';

type Db = Prisma.TransactionClient | PrismaService;

export interface LedgerEmployee {
  id: string;
  annual_leave_minutes: number;
  hired_on: Date | null;
}

/** The leave account of one employee and year, with what is left per origin year. */
export interface LeaveYearAccount {
  restMinutes: number;
  carryoverMinutes: number;
  openLots: LeaveLot[];
}

export function parseStoredLots(value: unknown): LeaveLot[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (lot): lot is LeaveLot =>
      typeof (lot as LeaveLot | null)?.originYear === 'number' &&
      typeof (lot as LeaveLot).minutes === 'number',
  );
}

async function loadYear(
  db: Db,
  tenantId: string,
  employeeIds: string[],
  year: number,
) {
  const scope = { tenant_id: tenantId, employee_id: { in: employeeIds } };
  const [balances, carryovers, struck, booked] = await Promise.all([
    db.employeeLeaveBalance.findMany({ where: { ...scope, year } }),
    db.employeeLeaveCarryover.findMany({ where: { ...scope, year } }),
    db.employeeLeaveForfeiture.findMany({
      where: { ...scope, year, reverted_at: null },
    }),
    db.leaveRequest.groupBy({
      by: ['employee_id'],
      where: {
        ...scope,
        status: { in: ACTIVE_LEAVE_STATUSES },
        leave_type: 'VACATION',
        start_on: {
          gte: new Date(Date.UTC(year, 0, 1)),
          lt: new Date(Date.UTC(year + 1, 0, 1)),
        },
      },
      _sum: { minutes_charged: true },
    }),
  ]);
  return { balances, carryovers, struck, booked };
}

function buildAccount(
  employee: LedgerEmployee,
  rows: Awaited<ReturnType<typeof loadYear>>,
  year: number,
  country: LeaveCountry,
): LeaveYearAccount {
  const own = <T extends { employee_id: string }>(list: T[]) =>
    list.filter((row) => row.employee_id === employee.id);
  const balance = own(rows.balances)[0];
  const allowanceMinutes = entitledAllowanceMinutes(
    balance?.allowance_minutes ?? employee.annual_leave_minutes,
    employee.hired_on,
    year,
    country,
  );
  const carryoverMinutes = balance?.carryover_minutes ?? 0;
  const bookedMinutes = own(rows.booked)[0]?._sum.minutes_charged ?? 0;
  const lots = balanceYearLots({
    year,
    allowanceMinutes,
    carryoverMinutes,
    storedLots: parseStoredLots(own(rows.carryovers)[0]?.lots),
    struck: own(rows.struck).map((row) => ({
      originYear: row.origin_year,
      minutes: row.minutes,
    })),
  });
  return {
    restMinutes: allowanceMinutes + carryoverMinutes - bookedMinutes,
    carryoverMinutes,
    openLots: consumeOldestFirst(lots, bookedMinutes),
  };
}

/** Accounts of `employees` for one year, keyed by employee id. */
export async function loadLeaveAccounts(
  db: Db,
  tenantId: string,
  employees: LedgerEmployee[],
  year: number,
  country: LeaveCountry,
): Promise<Map<string, LeaveYearAccount>> {
  const rows = await loadYear(
    db,
    tenantId,
    employees.map((employee) => employee.id),
    year,
  );
  return new Map(
    employees.map((employee) => [
      employee.id,
      buildAccount(employee, rows, year, country),
    ]),
  );
}

/** A schedule conversion rescales leave minutes: the year-end records of the converted years follow. */
export async function rescaleLeaveYearEndRecords(
  tx: Prisma.TransactionClient,
  tenantId: string,
  employeeId: string,
  fromYear: number,
  factor: number,
): Promise<void> {
  const where = {
    tenant_id: tenantId,
    employee_id: employeeId,
    year: { gte: fromYear },
  };
  const scale = (minutes: number) => Math.round(minutes * factor);
  const [carryovers, forfeitures] = await Promise.all([
    tx.employeeLeaveCarryover.findMany({ where }),
    tx.employeeLeaveForfeiture.findMany({ where }),
  ]);
  for (const row of carryovers) {
    await tx.employeeLeaveCarryover.updateMany({
      where: { id: row.id, tenant_id: tenantId },
      data: {
        minutes: scale(row.minutes),
        lots: parseStoredLots(row.lots).map((lot) => ({
          originYear: lot.originYear,
          minutes: scale(lot.minutes),
        })),
      },
    });
  }
  for (const row of forfeitures) {
    await tx.employeeLeaveForfeiture.updateMany({
      where: { id: row.id, tenant_id: tenantId },
      data: { minutes: scale(row.minutes) },
    });
  }
}

/** The latest request to use up leave of that year, as the employee sees it. */
export async function loadLatestReminder(
  db: Db,
  tenantId: string,
  employeeId: string,
  year: number,
): Promise<MyLeaveReminderDto | null> {
  const row = await db.employeeLeaveReminder.findFirst({
    where: { tenant_id: tenantId, employee_id: employeeId, year },
    orderBy: { sent_at: 'desc' },
  });
  return row
    ? {
        year: row.year,
        minutes: row.minutes,
        expiresOn: row.expires_on && formatUtcDateOnly(row.expires_on),
        sentAt: row.sent_at,
      }
    : null;
}
