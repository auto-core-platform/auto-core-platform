import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EmployeeRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { HrWorkScheduleService } from '../hr/hr-work-schedule.service.js';
import { EmployeeLeaveService } from './employee-leave.service.js';

describe('EmployeeLeaveService', () => {
  let service: EmployeeLeaveService;
  const mockPrisma = {
    site: {
      findFirst: vi.fn(),
    },
    employeeLeaveBalance: {
      findMany: vi.fn(),
      upsert: vi.fn(),
    },
    tenantMember: {
      findMany: vi.fn(),
    },
    leaveRequest: {
      groupBy: vi.fn(),
    },
    employeeWorkSchedule: {
      findMany: vi.fn(),
    },
  };

  const mockScheduleService = {
    seedInitialSchedule: vi.fn(),
    defaultAnnualLeaveMinutes: vi.fn(),
  };

  const baseEmployee = {
    id: 'emp-1',
    name: 'Jane Doe',
    role: EmployeeRole.MECHANIC,
    is_active: true,
    sort_order: 1,
    user_id: null,
    mother_language_code: null,
    hired_on: new Date('2024-03-01T00:00:00.000Z'),
    annual_leave_minutes: 12875,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.site.findFirst.mockResolvedValue({
      timezone: 'Europe/Vienna',
    });
    mockPrisma.employeeLeaveBalance.findMany.mockResolvedValue([]);
    mockPrisma.leaveRequest.groupBy.mockResolvedValue([]);
    mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue([]);
    mockPrisma.tenantMember.findMany.mockResolvedValue([]);
    service = new EmployeeLeaveService(
      mockPrisma as unknown as PrismaService,
      mockScheduleService as unknown as HrWorkScheduleService,
    );
  });

  it('resolves site timezone and calculates current local year and date', async () => {
    const year = await service.getCurrentLocalYear('tenant-1');
    const date = await service.getCurrentLocalDate('tenant-1');

    expect(typeof year).toBe('number');
    expect(year).toBeGreaterThanOrEqual(2026);
    expect(date instanceof Date).toBe(true);
    expect(mockPrisma.site.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', is_active: true },
      }),
    );
  });

  it('returns empty array when attachRemaining receives no employees', async () => {
    const result = await service.attachRemaining('tenant-1', []);
    expect(result).toEqual([]);
    expect(mockPrisma.employeeLeaveBalance.findMany).not.toHaveBeenCalled();
  });

  it('attaches remaining leave minutes from balance and booked requests', async () => {
    mockPrisma.employeeLeaveBalance.findMany.mockResolvedValue([
      {
        employee_id: 'emp-1',
        year: 2026,
        allowance_minutes: 12875,
        carryover_minutes: 1030,
      },
    ]);
    mockPrisma.leaveRequest.groupBy.mockResolvedValue([
      { employee_id: 'emp-1', _sum: { minutes_charged: 2850 } },
    ]);

    const result = await service.attachRemaining('tenant-1', [baseEmployee]);

    expect(result[0].remainingLeaveMinutes).toBe(11055);
    // AUT-1425: open requests reserve the balance like bookings.
    expect(
      mockPrisma.leaveRequest.groupBy.mock.calls[0][0].where.status,
    ).toEqual({ in: ['BOOKED', 'REQUESTED'] });
    expect(result[0].carryoverMinutes).toBe(1030);
    expect(result[0].leaveBalanceYear).toBe(2026);
  });

  it('attaches the average workday of the latest schedule version and falls back to 480 without one', async () => {
    const workingDay = (start: string, end: string, breakMinutes: number) => ({
      is_working: true,
      start_time: start,
      end_time: end,
      break_minutes: breakMinutes,
    });
    mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue([
      {
        employee_id: 'emp-1',
        effective_from: new Date('2020-01-01'),
        days: [workingDay('08:00', '17:00', 60)],
      },
      {
        employee_id: 'emp-1',
        effective_from: new Date('2021-01-01'),
        days: [workingDay('08:00', '12:30', 30)],
      },
    ]);

    const result = await service.attachRemaining('tenant-1', [
      baseEmployee,
      { ...baseEmployee, id: 'emp-2' },
    ]);

    expect(result[0].averageWorkdayMinutes).toBe(240);
    expect(result[1].averageWorkdayMinutes).toBe(480);
  });

  it('uses the earliest future schedule version when the hire date lies ahead, 480 only without any', async () => {
    const day = (end: string) => ({
      is_working: true,
      start_time: '08:00',
      end_time: end,
      break_minutes: 0,
    });
    const future = (from: string) => new Date(`${from}T00:00:00.000Z`);
    mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue([
      {
        employee_id: 'emp-1',
        effective_from: future('2999-01-04'),
        days: [day('15:42')],
      },
      {
        employee_id: 'emp-1',
        effective_from: future('2999-06-01'),
        days: [day('12:00')],
      },
    ]);

    const result = await service.attachRemaining('tenant-1', [
      baseEmployee,
      { ...baseEmployee, id: 'emp-2' },
    ]);

    expect(result[0].averageWorkdayMinutes).toBe(462);
    expect(result[1].averageWorkdayMinutes).toBe(480);
  });

  it('attaches e-mail and name of the linked login, scoped to the tenant', async () => {
    mockPrisma.tenantMember.findMany.mockResolvedValue([
      {
        user_id: 'user-1',
        user: {
          email: 'lukas@auto.core.at',
          firstName: 'Lukas',
          lastName: 'Hofer',
        },
      },
    ]);

    const [linked, unlinked] = await service.attachRemaining('tenant-1', [
      { ...baseEmployee, user_id: 'user-1' },
      { ...baseEmployee, id: 'emp-2', user_id: null },
    ]);

    expect(mockPrisma.tenantMember.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', user_id: { in: ['user-1'] } },
      }),
    );
    expect(linked.userEmail).toBe('lukas@auto.core.at');
    expect(linked.userDisplayName).toBe('Lukas Hofer');
    expect(unlinked.userEmail).toBeNull();
    expect(unlinked.userDisplayName).toBeNull();
  });

  it('returns no account when the login is not a member of the tenant', async () => {
    const [result] = await service.attachRemaining('tenant-1', [
      { ...baseEmployee, user_id: 'foreign-user' },
    ]);
    expect(result.userEmail).toBeNull();
    expect(result.userId).toBe('foreign-user');
  });

  it('reports zero remaining leave before the hire year', async () => {
    const year = await service.getCurrentLocalYear('tenant-1');
    const result = await service.attachRemaining('tenant-1', [
      {
        ...baseEmployee,
        annual_leave_minutes: 12000,
        hired_on: new Date(Date.UTC(year + 1, 0, 4)),
      },
    ]);

    expect(result[0].remainingLeaveMinutes).toBe(0);
    expect(result[0].entitledLeaveMinutes).toBe(0);
  });

  it('prorates the allowance in the hire year', async () => {
    const year = await service.getCurrentLocalYear('tenant-1');
    const result = await service.attachRemaining('tenant-1', [
      {
        ...baseEmployee,
        annual_leave_minutes: 12000,
        hired_on: new Date(Date.UTC(year, 8, 1)),
      },
    ]);

    expect(result[0].remainingLeaveMinutes).toBe(4000);
    expect(result[0].entitledLeaveMinutes).toBe(4000);
  });

  it('seeds schedule and computes default annual leave minutes', async () => {
    mockScheduleService.seedInitialSchedule.mockResolvedValue({
      id: 'sched-1',
      days: [
        {
          weekday: 1,
          is_working: true,
          start_time: '07:30',
          end_time: '17:00',
          break_minutes: 0,
        },
      ],
    });
    mockScheduleService.defaultAnnualLeaveMinutes.mockReturnValue(12875);

    const tx = {} as any;
    const effectiveFrom = new Date('2026-03-01T00:00:00.000Z');

    const minutes = await service.seedInitialScheduleAndAllowance(
      tx,
      'tenant-1',
      'emp-1',
      effectiveFrom,
    );

    expect(minutes).toBe(12875);
    expect(mockScheduleService.seedInitialSchedule).toHaveBeenCalledWith(
      tx,
      'tenant-1',
      'emp-1',
      effectiveFrom,
      undefined,
    );
  });

  it('respects requested annual leave minutes if provided', async () => {
    mockScheduleService.seedInitialSchedule.mockResolvedValue({
      id: 'sched-1',
      days: [],
    });

    const tx = {} as any;
    const effectiveFrom = new Date('2026-03-01T00:00:00.000Z');

    const minutes = await service.seedInitialScheduleAndAllowance(
      tx,
      'tenant-1',
      'emp-1',
      effectiveFrom,
      15000,
    );

    expect(minutes).toBe(15000);
    expect(
      mockScheduleService.defaultAnnualLeaveMinutes,
    ).not.toHaveBeenCalled();
  });

  it('converts requested annual leave days with the average workday of the newly seeded schedule', async () => {
    mockScheduleService.seedInitialSchedule.mockResolvedValue({
      id: 'sched-1',
      days: [1, 2, 3, 4, 5].map((weekday) => ({
        weekday,
        is_working: true,
        start_time: '07:30',
        end_time: '17:00',
        break_minutes: 0,
      })),
    });

    const tx = {} as any;
    const minutes = await service.seedInitialScheduleAndAllowance(
      tx,
      'tenant-1',
      'emp-1',
      new Date('2026-03-01T00:00:00.000Z'),
      undefined,
      25,
    );

    expect(mockScheduleService.seedInitialSchedule).toHaveBeenCalledWith(
      tx,
      'tenant-1',
      'emp-1',
      expect.any(Date),
      undefined,
    );
    expect(minutes).toBe(25 * 570);
    expect(
      mockScheduleService.defaultAnnualLeaveMinutes,
    ).not.toHaveBeenCalled();
  });

  it('upserts current year leave balance', async () => {
    const tx = {
      employeeLeaveBalance: {
        upsert: vi.fn().mockResolvedValue({}),
      },
    } as any;

    await service.updateCurrentYearLeaveBalance(
      tx,
      'tenant-1',
      'emp-1',
      12000,
      14000,
    );

    expect(tx.employeeLeaveBalance.upsert).toHaveBeenCalledWith({
      where: {
        tenant_id_employee_id_year: {
          tenant_id: 'tenant-1',
          employee_id: 'emp-1',
          year: expect.any(Number),
        },
      },
      create: {
        tenant_id: 'tenant-1',
        employee_id: 'emp-1',
        year: expect.any(Number),
        allowance_minutes: 14000,
        carryover_minutes: 0,
      },
      update: { allowance_minutes: { increment: 2000 } },
    });
  });
});
