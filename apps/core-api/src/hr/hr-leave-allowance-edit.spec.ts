import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EmployeeService } from '../employee/employee.service.js';
import { HrLeaveService } from './hr-leave.service.js';
import { HrWorkScheduleLeaveConversion } from './hr-work-schedule.leave-conversion.js';
import { allSitesScope } from './hr-site-scope.spec.support.js';

const TENANT = 'tenant-1';
const EMPLOYEE = 'emp-1';

function week(start: string, end: string, breakMinutes: number) {
  return [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    is_working: weekday <= 5,
    start_time: weekday <= 5 ? start : null,
    end_time: weekday <= 5 ? end : null,
    break_minutes: weekday <= 5 ? breakMinutes : 0,
  }));
}

const FULL = week('07:00', '16:30', 60); // 5 x 510 min
const HALF = week('08:00', '12:00', 0); // 5 x 240 min

type Increment = { increment: number };
type BalanceRow = {
  year: number;
  allowance_minutes: number;
  carryover_minutes: number;
};

/** One employee with real state, so the conversion and a later allowance edit work on the same rows. */
function setup(input: {
  annual?: number;
  booked: number;
  hiredOn?: string;
  balances?: BalanceRow[];
}) {
  const employee = {
    id: EMPLOYEE,
    tenant_id: TENANT,
    name: 'Part Timer',
    role: 'MECHANIC',
    is_active: true,
    sort_order: 0,
    user_id: null,
    annual_leave_minutes: input.annual ?? 12000,
    hired_on: input.hiredOn ? new Date(input.hiredOn) : null,
  };
  const balances = new Map<number, BalanceRow>(
    (input.balances ?? []).map((row) => [row.year, { ...row }]),
  );
  const summer = {
    id: 'summer',
    minutes_charged: input.booked,
    end_on: new Date('2026-08-14T00:00:00.000Z'),
  };

  const prisma = {
    $transaction: (run: (tx: unknown) => unknown) => run(prisma),
    site: {
      findFirst: vi.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
    },
    employee: {
      findFirst: vi.fn(() => Promise.resolve({ ...employee })),
      findFirstOrThrow: vi.fn(() => Promise.resolve({ ...employee })),
      updateMany: vi.fn(({ data }: { data: object }) => {
        Object.assign(employee, data);
        return Promise.resolve({ count: 1 });
      }),
    },
    employeeWorkSchedule: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn(
        ({ where }: { where: { effective_from?: { gt?: Date } } }) =>
          Promise.resolve(
            where.effective_from && !where.effective_from.gt
              ? [{ days: FULL }]
              : [],
          ),
      ),
    },
    employeeLeaveCarryover: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn(),
    },
    employeeLeaveForfeiture: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn(),
    },
    employeeLeaveBalance: {
      findFirst: vi.fn(({ where }: { where: { year: number } }) =>
        Promise.resolve(balances.get(where.year) ?? null),
      ),
      findMany: vi.fn(({ where }: { where: { year: unknown } }) =>
        Promise.resolve(
          typeof where.year === 'number' && balances.has(where.year)
            ? [{ employee_id: EMPLOYEE, ...balances.get(where.year) }]
            : [],
        ),
      ),
      upsert: vi.fn(
        ({
          where,
          create,
          update,
        }: {
          where: { tenant_id_employee_id_year: { year: number } };
          create: BalanceRow;
          update: {
            allowance_minutes?: number | Increment;
            carryover_minutes?: number;
          };
        }) => {
          const { year } = where.tenant_id_employee_id_year;
          const row = balances.get(year);
          if (!row) {
            balances.set(year, { ...create });
            return Promise.resolve({ ...create });
          }
          const { allowance_minutes: allowance, carryover_minutes: carry } =
            update;
          if (typeof allowance === 'number') row.allowance_minutes = allowance;
          else if (allowance) row.allowance_minutes += allowance.increment;
          if (carry !== undefined) row.carryover_minutes = carry;
          return Promise.resolve({ ...row });
        },
      ),
    },
    leaveRequest: {
      findMany: vi.fn(({ where }: { where: { start_on: { gte: Date } } }) =>
        Promise.resolve(
          where.start_on.gte.getUTCFullYear() === 2026 ? [{ ...summer }] : [],
        ),
      ),
      groupBy: vi.fn(() =>
        Promise.resolve([
          {
            employee_id: EMPLOYEE,
            _sum: { minutes_charged: summer.minutes_charged },
          },
        ]),
      ),
      aggregate: vi.fn(({ where }: { where: { start_on: { gte: Date } } }) =>
        Promise.resolve({
          _sum: {
            minutes_charged:
              where.start_on.gte.getUTCFullYear() === 2026
                ? summer.minutes_charged
                : 0,
          },
        }),
      ),
    },
  };

  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue(TENANT),
    getAuthenticatedUser: vi.fn().mockReturnValue({ role: 'OWNER' }),
  };
  const employees = new EmployeeService(
    prisma as never,
    tenantContext as never,
    {} as never,
    allSitesScope(),
  );
  const leave = new HrLeaveService(
    prisma as never,
    tenantContext as never,
    { assertOwnerAdmin: vi.fn() } as never,
    {
      loadTenantCalendar: vi
        .fn()
        .mockResolvedValue({ timezone: 'Europe/Vienna' }),
    } as never,
    allSitesScope(),
  );

  return {
    employee,
    balances,
    convertToHalfDays: () =>
      new HrWorkScheduleLeaveConversion(prisma as never).applyOnCreate(
        prisma as never,
        TENANT,
        EMPLOYEE,
        new Date('2026-09-01T00:00:00.000Z'),
        HALF,
      ),
    /** Remaining minutes that the edit reports, per write path. */
    edit: {
      employeePatch: async (minutes: number) =>
        (await employees.update(EMPLOYEE, { annualLeaveMinutes: minutes }))
          .remainingLeaveMinutes,
      balancePatch: async (minutes: number, year = 2026) =>
        (
          await leave.patchLeaveBalance(EMPLOYEE, {
            year,
            allowanceMinutes: minutes,
          })
        ).remainingMinutes,
    },
  };
}

describe('leave allowance edit', () => {
  beforeEach(() => {
    vi.useFakeTimers().setSystemTime(new Date('2026-09-15T10:00:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  describe.each(['employeePatch', 'balancePatch'] as const)(
    'through %s',
    (path) => {
      it.each([
        // 10 of 23.5 days booked in summer: 3247 min (13.5 days) are open after the switch.
        ['raised to 25 days', 5100, 6000, 3600],
        ['retyped as the displayed 23.5 days', 5100, 5640, 3240],
        ['saved unchanged', 5100, 5647, 3247],
        // 20 days booked: 847 min are open.
        ['raised after 20 booked days', 10200, 6000, 1200],
        ['lowered below the booked leave', 10200, 4000, -800],
      ])(
        'keeps the converted leave when %s',
        async (_name, booked, allowance, remaining) => {
          const { employee, balances, convertToHalfDays, edit } = setup({
            booked,
          });
          await convertToHalfDays();
          expect(employee.annual_leave_minutes).toBe(5647);
          const converted = balances.get(2026)!.allowance_minutes;
          expect(converted).toBeGreaterThan(5647);

          expect(await edit[path](allowance)).toBe(remaining);
          expect(employee.annual_leave_minutes).toBe(allowance);
          expect(balances.get(2026)!.allowance_minutes).toBe(
            converted + allowance - 5647,
          );
        },
      );

      it('prorates only the difference in the hire year', async () => {
        const { balances, convertToHalfDays, edit } = setup({
          booked: 2550,
          hiredOn: '2026-07-02T00:00:00.000Z',
        });
        await convertToHalfDays();
        // Entitled 6000, 2550 booked: 3450 open become 1624.
        const before = Math.round(balances.get(2026)!.allowance_minutes / 2);
        expect(before - 2550).toBe(1624);

        // 600 more per year are 300 more for 6 of 12 months.
        expect(await edit[path](5647 + 600)).toBe(1624 + 300);
      });

      it('creates a missing balance with the new allowance', async () => {
        const { balances, edit } = setup({ booked: 5100 });

        expect(await edit[path](13000)).toBe(13000 - 5100);
        expect(balances.get(2026)).toMatchObject({
          allowance_minutes: 13000,
          carryover_minutes: 0,
        });
      });
    },
  );

  it('sets the allowance of another year as given and keeps the employee default', async () => {
    const { employee, balances, edit } = setup({
      booked: 5100,
      balances: [{ year: 2027, allowance_minutes: 9000, carryover_minutes: 0 }],
    });

    expect(await edit.balancePatch(11000, 2027)).toBe(11000);
    expect(balances.get(2027)!.allowance_minutes).toBe(11000);
    expect(employee.annual_leave_minutes).toBe(12000);
  });
});
