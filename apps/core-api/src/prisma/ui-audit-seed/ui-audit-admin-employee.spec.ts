import { jest } from '@jest/globals';
import { AttendanceEventType, EmployeeRole } from '@prisma/client';
import { HrAttendanceService } from '../../hr/hr-attendance.service.js';
import { HrLeaveService } from '../../hr/hr-leave.service.js';
import { HrWorkScheduleService } from '../../hr/hr-work-schedule.service.js';
import { SystemPrismaService } from '../system-prisma.service.js';
import {
  UI_AUDIT_ADMIN_EMPLOYEE,
  adminPunchPlan,
  seedUiAuditAdminEmployee,
} from './ui-audit-admin-employee.js';
import type { UiAuditSeedContext } from './ui-audit-context.js';

const TENANT = 'tenant-1';
const ADMIN_USER_ID = 'user-admin';

type State = {
  employee: { id: string } | null;
  scheduleCount: number;
  balance: { id: string } | null;
  attendanceCount: number;
};

function buildContext(state: State) {
  const prisma = {
    employee: {
      findFirst: jest.fn(async () => state.employee),
      create: jest.fn(async () => ({ id: 'emp-new' })),
    },
    employeeWorkSchedule: {
      count: jest.fn(async () => state.scheduleCount),
    },
    employeeLeaveBalance: {
      findFirst: jest.fn(async () => state.balance),
    },
    attendanceEvent: {
      count: jest.fn(async () => state.attendanceCount),
    },
  };
  const system = {
    user: {
      findUnique: jest.fn(async () => ({
        id: ADMIN_USER_ID,
        firebaseUid: 'fb-admin',
        memberships: [{ role: 'ADMIN' }],
      })),
    },
  };
  const attendance = { punchEmployee: jest.fn(async () => ({})) };
  const leave = { patchLeaveBalance: jest.fn(async () => ({})) };
  const schedules = { createForEmployee: jest.fn(async () => ({})) };
  const services = new Map<unknown, unknown>([
    [SystemPrismaService, system],
    [HrAttendanceService, attendance],
    [HrLeaveService, leave],
    [HrWorkScheduleService, schedules],
  ]);
  const ctx = {
    app: { get: (token: unknown) => services.get(token) },
    prisma,
    tenantId: TENANT,
    sites: { main: 'site-main', graz: 'site-graz' },
    admin: {
      firebaseUid: 'fb-admin',
      email: 'testauto@auto.core.at',
      role: 'ADMIN',
    },
    log: jest.fn(),
  } as unknown as UiAuditSeedContext;
  return { ctx, prisma, attendance, leave, schedules };
}

describe('seedUiAuditAdminEmployee', () => {
  const now = new Date('2026-12-05T10:00:00.000Z');

  it('links a new employee to the admin user and seeds schedule, entitlement and clock times', async () => {
    const { ctx, prisma, attendance, leave, schedules } = buildContext({
      employee: null,
      scheduleCount: 0,
      balance: null,
      attendanceCount: 0,
    });

    const id = await seedUiAuditAdminEmployee(ctx, now);

    expect(id).toBe('emp-new');
    expect(prisma.employee.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: TENANT, user_id: ADMIN_USER_ID },
      }),
    );
    expect(prisma.employee.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenant_id: TENANT,
          user_id: ADMIN_USER_ID,
          name: UI_AUDIT_ADMIN_EMPLOYEE.name,
          role: EmployeeRole.WORKSHOP_MANAGER,
        }),
      }),
    );
    expect(schedules.createForEmployee).toHaveBeenCalledTimes(1);
    expect(leave.patchLeaveBalance).toHaveBeenCalledWith('emp-new', {
      year: 2026,
      allowanceMinutes: UI_AUDIT_ADMIN_EMPLOYEE.allowanceMinutes,
      carryoverMinutes: UI_AUDIT_ADMIN_EMPLOYEE.carryoverMinutes,
    });
    expect(prisma.employeeLeaveBalance.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: TENANT, employee_id: 'emp-new', year: 2026 },
      }),
    );
    expect(attendance.punchEmployee).toHaveBeenCalledTimes(
      adminPunchPlan().length,
    );
    expect(attendance.punchEmployee).toHaveBeenCalledWith(
      expect.objectContaining({
        employeeId: 'emp-new',
        type: AttendanceEventType.CLOCK_IN,
        note: expect.stringMatching(/^UIA-ZE-ADM/),
      }),
    );
  });

  it('changes nothing when the employee already has schedule, entitlement and clock times', async () => {
    const { ctx, prisma, attendance, leave, schedules } = buildContext({
      employee: { id: 'emp-1' },
      scheduleCount: 1,
      balance: { id: 'bal-1' },
      attendanceCount: 3,
    });

    const id = await seedUiAuditAdminEmployee(ctx, now);

    expect(id).toBe('emp-1');
    expect(prisma.employee.create).not.toHaveBeenCalled();
    expect(schedules.createForEmployee).not.toHaveBeenCalled();
    expect(leave.patchLeaveBalance).not.toHaveBeenCalled();
    expect(attendance.punchEmployee).not.toHaveBeenCalled();
  });

  it('does not punch an employee that already has any clock event (e.g. from the HR seed)', async () => {
    const { ctx, prisma, attendance } = buildContext({
      employee: { id: 'emp-1' },
      scheduleCount: 1,
      balance: null,
      attendanceCount: 1,
    });

    await seedUiAuditAdminEmployee(ctx, now);

    expect(prisma.attendanceEvent.count).toHaveBeenCalledWith({
      where: { tenant_id: TENANT, employee_id: 'emp-1' },
    });
    expect(attendance.punchEmployee).not.toHaveBeenCalled();
  });
});

describe('adminPunchPlan', () => {
  it('ends clocked in today and alternates valid in/out transitions', () => {
    const plan = adminPunchPlan();
    expect(plan.at(-1)).toEqual(
      expect.objectContaining({ type: AttendanceEventType.CLOCK_IN, day: 0 }),
    );
    let clockedIn = false;
    for (const punch of plan) {
      if (punch.type === AttendanceEventType.CLOCK_IN) {
        expect(clockedIn).toBe(false);
        clockedIn = true;
      } else {
        expect(clockedIn).toBe(true);
        clockedIn = false;
      }
    }
  });
});
