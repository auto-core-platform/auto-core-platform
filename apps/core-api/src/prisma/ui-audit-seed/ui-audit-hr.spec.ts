import { describe, expect, it, vi } from 'vitest';
import { getExplicitSiteId } from '../../common/services/explicit-site.storage.js';
import type { UiAuditSeedContext } from './ui-audit-context.js';
import { seedUiAuditHr } from './ui-audit-hr.js';
import type { UiAuditMasterData } from './ui-audit-master-data.js';

const master = {
  mechanicEmployeeId: 'e-mech',
  advisorEmployeeId: 'e-adv',
  seedEmployeeIds: ['e-mech', 'e-adv'],
} as unknown as UiAuditMasterData;

function buildContext(markedEmployeeIds: string[]) {
  const attendance = { punchEmployee: vi.fn().mockResolvedValue({}) };
  const leave = {
    createEmployeeLeave: vi.fn().mockResolvedValue({ id: 'leave-1' }),
    cancelLeave: vi.fn().mockResolvedValue({}),
  };
  const schedules = { createForEmployee: vi.fn().mockResolvedValue({}) };
  const byName: Record<string, unknown> = {
    HrAttendanceService: attendance,
    HrLeaveService: leave,
    HrWorkScheduleService: schedules,
  };
  const prisma = {
    employee: {
      findMany: vi.fn(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(where.id.in.map((id) => ({ id, name: id }))),
      ),
    },
    attendanceEvent: {
      count: vi.fn(({ where }: { where: { employee_id: string } }) =>
        Promise.resolve(markedEmployeeIds.includes(where.employee_id) ? 3 : 0),
      ),
    },
    employeeWorkSchedule: {
      count: vi.fn().mockResolvedValue(1),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    leaveRequest: { findFirst: vi.fn().mockResolvedValue({ id: 'x' }) },
  };
  const ctx = {
    app: { get: vi.fn((token: { name: string }) => byName[token.name]) },
    prisma,
    tenantId: 'tenant-1',
    sites: { main: 'site-main', graz: 'site-graz' },
    admin: { firebaseUid: 'admin', email: 'admin@x', role: 'ADMIN' },
    log: vi.fn(),
  } as unknown as UiAuditSeedContext;
  return { ctx, attendance, prisma };
}

describe('seedUiAuditHr clock times (AUT-1277)', () => {
  it('punches only the seed employees, never other active staff of the tenant', async () => {
    const { ctx, attendance, prisma } = buildContext([]);

    await seedUiAuditHr(ctx, master);

    expect(prisma.employee.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: { in: ['e-mech', 'e-adv'] } }),
      }),
    );
    const punched = new Set(
      attendance.punchEmployee.mock.calls.map(([dto]) => dto.employeeId),
    );
    expect(punched).toEqual(new Set(['e-mech', 'e-adv']));
  });

  it('punches each employee at the site of their schedule (AUT-4928)', async () => {
    const { ctx, attendance, prisma } = buildContext([]);
    prisma.employeeWorkSchedule.findFirst.mockImplementation(({ where }) =>
      Promise.resolve(
        where.employee_id === 'e-mech' ? { site_id: 'site-graz' } : null,
      ),
    );
    const siteOf = new Map<string, string | undefined>();
    attendance.punchEmployee.mockImplementation(({ employeeId }) => {
      siteOf.set(employeeId, getExplicitSiteId());
      return Promise.resolve({});
    });

    await seedUiAuditHr(ctx, master);

    expect(Object.fromEntries(siteOf)).toEqual({
      'e-mech': 'site-graz',
      'e-adv': 'site-main',
    });
  });

  it('completes an interrupted run: skips the marked employee, punches the other', async () => {
    const { ctx, attendance } = buildContext(['e-mech']);

    await seedUiAuditHr(ctx, master);

    const punched = new Set(
      attendance.punchEmployee.mock.calls.map(([dto]) => dto.employeeId),
    );
    expect(punched).toEqual(new Set(['e-adv']));
  });

  it('changes nothing on a second run', async () => {
    const { ctx, attendance } = buildContext(['e-mech', 'e-adv']);

    await seedUiAuditHr(ctx, master);

    expect(attendance.punchEmployee).not.toHaveBeenCalled();
  });
});
