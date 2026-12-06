import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AttendanceEventSource, AttendanceEventType } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { HrAttendanceService } from './hr-attendance.service.js';
import { HrIdentityService } from './hr-identity.service.js';

describe('HrAttendanceService', () => {
  let service: HrAttendanceService;
  let prisma: {
    $transaction: jest.Mock;
    attendanceEvent: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      create: jest.Mock;
    };
    employee: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
    };
    site: {
      findFirst: jest.Mock;
    };
    employeeLeaveBalance: {
      findFirst: jest.Mock;
    };
    leaveRequest: {
      aggregate: jest.Mock;
    };
    laborEntry: { findMany: jest.Mock; updateMany: jest.Mock };
    workshopTask: { updateMany: jest.Mock };
  };
  let identity: {
    resolveMe: jest.Mock;
    assertOwnerAdmin: jest.Mock;
  };
  let tenantContext: {
    getTenantId: jest.Mock;
  };
  let realtime: { emitEntityUpdated: jest.Mock };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => cb(prisma)),
      attendanceEvent: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
      },
      employee: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
      },
      site: {
        findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
      },
      employeeLeaveBalance: {
        findFirst: jest.fn(),
      },
      leaveRequest: {
        aggregate: jest.fn(),
      },
      laborEntry: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      workshopTask: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    identity = {
      resolveMe: jest.fn().mockResolvedValue({
        id: 'emp-1',
        name: 'Ada Lovelace',
        role: 'MECHANIC',
        hired_on: new Date('2024-01-01'),
        annual_leave_minutes: 12875,
      }),
      assertOwnerAdmin: jest.fn(),
    };
    tenantContext = {
      getTenantId: jest.fn().mockResolvedValue('tenant-1'),
    };

    realtime = { emitEntityUpdated: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HrAttendanceService,
        { provide: PrismaService, useValue: prisma },
        { provide: HrIdentityService, useValue: identity },
        { provide: TenantContextService, useValue: tenantContext },
        { provide: DashboardRealtimeService, useValue: realtime },
      ],
    }).compile();

    service = module.get<HrAttendanceService>(HrAttendanceService);
  });

  describe('punchMe closes open labor time (AUT-1478)', () => {
    const created = (type: AttendanceEventType) => ({
      id: 'evt-x',
      tenant_id: 'tenant-1',
      employee_id: 'emp-1',
      type,
      source: AttendanceEventSource.SELF,
      occurred_at: new Date(),
      note: null,
      createdAt: new Date(),
    });

    it.each([
      AttendanceEventType.CLOCK_OUT,
      AttendanceEventType.PAUSE,
      AttendanceEventType.DOCTOR,
    ])('%s closes the open labor entry tenant-scoped and pauses the task', async (type) => {
      prisma.attendanceEvent.findFirst.mockResolvedValue({
        type: AttendanceEventType.CLOCK_IN,
      });
      prisma.attendanceEvent.create.mockResolvedValue(created(type));
      prisma.laborEntry.findMany.mockResolvedValue([
        { id: 'le-1', workshop_task_id: 'task-1' },
      ]);

      await service.punchMe(type);

      expect(prisma.laborEntry.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: 'tenant-1', employee_id: 'emp-1', ended_at: null },
        }),
      );
      const update = prisma.laborEntry.updateMany.mock.calls[0][0];
      expect(update.where).toEqual({
        id: 'le-1',
        tenant_id: 'tenant-1',
        ended_at: null,
      });
      expect(update.data.ended_at).toEqual(
        prisma.attendanceEvent.create.mock.calls[0][0].data.occurred_at,
      );
      expect(prisma.workshopTask.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: 'tenant-1', id: 'task-1' }),
          data: { status: 'PAUSED' },
        }),
      );
      expect(realtime.emitEntityUpdated).toHaveBeenCalledTimes(1);
      expect(realtime.emitEntityUpdated).toHaveBeenCalledWith('tenant-1', {
        type: 'WORKSHOP_TASK',
        action: 'UPDATED',
        entityId: 'task-1',
      });
    });

    it('CLOCK_OUT without open labor entry writes no labor updates', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue({
        type: AttendanceEventType.CLOCK_IN,
      });
      prisma.attendanceEvent.create.mockResolvedValue(
        created(AttendanceEventType.CLOCK_OUT),
      );

      await service.punchMe(AttendanceEventType.CLOCK_OUT);

      expect(prisma.laborEntry.updateMany).not.toHaveBeenCalled();
      expect(prisma.workshopTask.updateMany).not.toHaveBeenCalled();
      expect(realtime.emitEntityUpdated).not.toHaveBeenCalled();
    });

    it('CLOCK_IN never touches labor entries', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);
      prisma.attendanceEvent.create.mockResolvedValue(
        created(AttendanceEventType.CLOCK_IN),
      );

      await service.punchMe(AttendanceEventType.CLOCK_IN);

      expect(prisma.laborEntry.findMany).not.toHaveBeenCalled();
    });
  });

  describe('punchMe & State Transitions', () => {
    it('CLOCK_IN from CLOCKED_OUT succeeds and returns CLOCKED_IN', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);
      const created = {
        id: 'evt-1',
        tenant_id: 'tenant-1',
        employee_id: 'emp-1',
        type: AttendanceEventType.CLOCK_IN,
        source: AttendanceEventSource.SELF,
        occurred_at: new Date('2026-08-22T08:00:00Z'),
        note: null,
        createdAt: new Date('2026-08-22T08:00:00Z'),
      };
      prisma.attendanceEvent.create.mockResolvedValue(created);

      const result = await service.punchMe(AttendanceEventType.CLOCK_IN);

      expect(result.state).toBe('CLOCKED_IN');
      expect(result.event.id).toBe('evt-1');
      expect(prisma.attendanceEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: 'tenant-1',
          employee_id: 'emp-1',
          type: AttendanceEventType.CLOCK_IN,
          source: AttendanceEventSource.SELF,
        }),
      });
    });

    it('rejects a self punch when a later event exists (AUT-1375) and stores nothing', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue({
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: new Date(Date.now() + 60 * 60 * 1000),
      });

      const attempt = service.punchMe(AttendanceEventType.PAUSE);
      await expect(attempt).rejects.toBeInstanceOf(ConflictException);
      await expect(attempt).rejects.toMatchObject({
        response: { code: 'HR_ATTENDANCE_LATER_EVENT_EXISTS' },
      });
      expect(prisma.attendanceEvent.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: 'tenant-1', employee_id: 'emp-1' },
        }),
      );
      expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
    });

    it('PAUSE while CLOCKED_OUT returns 409 Conflict', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue({
        type: AttendanceEventType.CLOCK_OUT,
        occurred_at: new Date('2026-08-21T17:00:00Z'),
      });

      await expect(
        service.punchMe(AttendanceEventType.PAUSE),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('second CLOCK_IN while CLOCKED_IN returns 409 Conflict', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue({
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: new Date('2026-08-22T08:00:00Z'),
      });

      await expect(
        service.punchMe(AttendanceEventType.CLOCK_IN),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('PAUSE from CLOCKED_IN succeeds and returns PAUSED', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue({
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: new Date('2026-08-22T08:00:00Z'),
      });
      prisma.attendanceEvent.create.mockResolvedValue({
        id: 'evt-2',
        tenant_id: 'tenant-1',
        employee_id: 'emp-1',
        type: AttendanceEventType.PAUSE,
        source: AttendanceEventSource.SELF,
        occurred_at: new Date('2026-08-22T12:00:00Z'),
        note: 'Lunch break',
        createdAt: new Date('2026-08-22T12:00:00Z'),
      });

      const result = await service.punchMe(AttendanceEventType.PAUSE, 'Lunch break');
      expect(result.state).toBe('PAUSED');
      expect(result.event.note).toBe('Lunch break');
    });

    it('DOCTOR from CLOCKED_IN succeeds and returns AT_DOCTOR', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue({
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: new Date('2026-08-22T08:00:00Z'),
      });
      prisma.attendanceEvent.create.mockResolvedValue({
        id: 'evt-3',
        tenant_id: 'tenant-1',
        employee_id: 'emp-1',
        type: AttendanceEventType.DOCTOR,
        source: AttendanceEventSource.SELF,
        occurred_at: new Date('2026-08-22T10:00:00Z'),
        note: null,
        createdAt: new Date('2026-08-22T10:00:00Z'),
      });

      const result = await service.punchMe(AttendanceEventType.DOCTOR);
      expect(result.state).toBe('AT_DOCTOR');
    });

    it('CLOCK_IN from PAUSED resumes to CLOCKED_IN', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue({
        type: AttendanceEventType.PAUSE,
        occurred_at: new Date('2026-08-22T12:00:00Z'),
      });
      prisma.attendanceEvent.create.mockResolvedValue({
        id: 'evt-4',
        tenant_id: 'tenant-1',
        employee_id: 'emp-1',
        type: AttendanceEventType.CLOCK_IN,
        source: AttendanceEventSource.SELF,
        occurred_at: new Date('2026-08-22T12:30:00Z'),
        note: null,
        createdAt: new Date('2026-08-22T12:30:00Z'),
      });

      const result = await service.punchMe(AttendanceEventType.CLOCK_IN);
      expect(result.state).toBe('CLOCKED_IN');
    });

    it('CLOCK_OUT from AT_DOCTOR returns CLOCKED_OUT', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue({
        type: AttendanceEventType.DOCTOR,
        occurred_at: new Date('2026-08-22T10:00:00Z'),
      });
      prisma.attendanceEvent.create.mockResolvedValue({
        id: 'evt-5',
        tenant_id: 'tenant-1',
        employee_id: 'emp-1',
        type: AttendanceEventType.CLOCK_OUT,
        source: AttendanceEventSource.SELF,
        occurred_at: new Date('2026-08-22T16:00:00Z'),
        note: null,
        createdAt: new Date('2026-08-22T16:00:00Z'),
      });

      const result = await service.punchMe(AttendanceEventType.CLOCK_OUT);
      expect(result.state).toBe('CLOCKED_OUT');
    });
  });

  describe('punchEmployee (Manager)', () => {
    it('creates attendance event with MANAGER source', async () => {
      prisma.employee.findFirst.mockResolvedValue({ id: 'emp-2', is_active: true });
      prisma.attendanceEvent.findFirst.mockResolvedValue({
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: new Date('2026-08-22T08:00:00Z'),
      });
      prisma.attendanceEvent.create.mockResolvedValue({
        id: 'evt-mgr-1',
        tenant_id: 'tenant-1',
        employee_id: 'emp-2',
        type: AttendanceEventType.CLOCK_OUT,
        source: AttendanceEventSource.MANAGER,
        occurred_at: new Date('2026-08-22T17:00:00Z'),
        note: 'Manager close',
        createdAt: new Date('2026-08-22T17:00:00Z'),
      });

      const result = await service.punchEmployee({
        employeeId: 'emp-2',
        type: AttendanceEventType.CLOCK_OUT,
        occurredAt: '2026-08-22T17:00:00Z',
        note: 'Manager close',
      });

      expect(identity.assertOwnerAdmin).toHaveBeenCalled();
      expect(result.state).toBe('CLOCKED_OUT');
      expect(prisma.attendanceEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          employee_id: 'emp-2',
          source: AttendanceEventSource.MANAGER,
          occurred_at: new Date('2026-08-22T17:00:00Z'),
        }),
      });
    });

    it('rejects a manager punch without occurredAt when a later event exists (AUT-1375)', async () => {
      prisma.employee.findFirst.mockResolvedValue({ id: 'emp-2', is_active: true });
      prisma.attendanceEvent.findFirst.mockResolvedValue({
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: new Date(Date.now() + 60 * 60 * 1000),
      });

      const attempt = service.punchEmployee({
        employeeId: 'emp-2',
        type: AttendanceEventType.PAUSE,
      });
      await expect(attempt).rejects.toBeInstanceOf(ConflictException);
      await expect(attempt).rejects.toMatchObject({
        response: { code: 'HR_ATTENDANCE_LATER_EVENT_EXISTS' },
      });
      expect(prisma.attendanceEvent.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: 'tenant-1', employee_id: 'emp-2' },
        }),
      );
      expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
    });

    it('throws NotFoundException if target employee is not found', async () => {
      prisma.employee.findFirst.mockResolvedValue(null);

      await expect(
        service.punchEmployee({
          employeeId: 'emp-unknown',
          type: AttendanceEventType.CLOCK_IN,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws ConflictException if manager occurredAt is <= previous occurred_at', async () => {
      prisma.employee.findFirst.mockResolvedValue({ id: 'emp-2', is_active: true });
      prisma.attendanceEvent.findFirst.mockResolvedValue({
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: new Date('2026-08-22T08:00:00Z'),
      });

      await expect(
        service.punchEmployee({
          employeeId: 'emp-2',
          type: AttendanceEventType.CLOCK_OUT,
          occurredAt: '2026-08-22T07:59:59Z',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    describe('future occurredAt', () => {
      const lastEvent = {
        type: AttendanceEventType.CLOCK_OUT,
        occurred_at: new Date('2020-01-01T00:00:00Z'),
      };

      beforeEach(() => {
        jest.useFakeTimers().setSystemTime(new Date('2026-08-22T10:00:00Z'));
        prisma.employee.findFirst.mockResolvedValue({ id: 'emp-2', is_active: true });
        prisma.attendanceEvent.findFirst.mockResolvedValue(lastEvent);
      });
      afterEach(() => jest.useRealTimers());

      it('rejects occurredAt beyond the tolerance with a coded 400 and stores nothing', async () => {
        const call = service.punchEmployee({
          employeeId: 'emp-2',
          type: AttendanceEventType.CLOCK_IN,
          occurredAt: '2026-08-22T10:02:01Z',
        });
        await expect(call).rejects.toBeInstanceOf(BadRequestException);
        await expect(call).rejects.toMatchObject({
          response: { code: 'HR_ATTENDANCE_OCCURRED_AT_IN_FUTURE' },
        });
        expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
      });

      it.each([
        ['2026-08-22T12:02:00+02:00', true],
        ['2026-08-22T12:02:01+02:00', false],
        ['2026-08-22T09:02:01-01:00', false],
      ])('compares offset timestamp %s as an instant (accepted: %s)', async (occurredAt, accepted) => {
        prisma.attendanceEvent.create.mockResolvedValue({
          id: 'e1',
          type: AttendanceEventType.CLOCK_IN,
          source: 'MANAGER',
          occurred_at: new Date(occurredAt),
          note: null,
        });
        const call = service.punchEmployee({
          employeeId: 'emp-2',
          type: AttendanceEventType.CLOCK_IN,
          occurredAt,
        });
        if (accepted) {
          await expect(call).resolves.toMatchObject({ state: 'CLOCKED_IN' });
        } else {
          await expect(call).rejects.toMatchObject({
            response: { code: 'HR_ATTENDANCE_OCCURRED_AT_IN_FUTURE' },
          });
          expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
        }
      });

      it('scopes the employee and last-event lookups to the tenant', async () => {
        await expect(
          service.punchEmployee({
            employeeId: 'emp-2',
            type: AttendanceEventType.CLOCK_IN,
            occurredAt: '2026-08-23T10:00:00Z',
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(prisma.employee.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ tenant_id: 'tenant-1' }),
          }),
        );
        expect(prisma.attendanceEvent.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ tenant_id: 'tenant-1' }),
          }),
        );
      });

      it('accepts occurredAt exactly at the tolerance boundary', async () => {
        prisma.attendanceEvent.create.mockResolvedValue({
          id: 'e1',
          type: AttendanceEventType.CLOCK_IN,
          source: 'MANAGER',
          occurred_at: new Date('2026-08-22T10:02:00Z'),
          note: null,
        });
        await expect(
          service.punchEmployee({
            employeeId: 'emp-2',
            type: AttendanceEventType.CLOCK_IN,
            occurredAt: '2026-08-22T10:02:00Z',
          }),
        ).resolves.toMatchObject({ state: 'CLOCKED_IN' });
        expect(prisma.attendanceEvent.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              occurred_at: new Date('2026-08-22T10:02:00Z'),
            }),
          }),
        );
      });
    });
  });

  describe('getMeProfile', () => {
    it('returns the resolved tenant timezone', async () => {
      prisma.site.findFirst.mockResolvedValue({
        timezone: 'America/Los_Angeles',
      });
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);
      prisma.employeeLeaveBalance.findFirst.mockResolvedValue(null);
      prisma.leaveRequest.aggregate.mockResolvedValue({
        _sum: { minutes_charged: null },
      });

      const result = await service.getMeProfile();

      expect(result.timezone).toBe('America/Los_Angeles');
    });
  });

  describe('clock response timezone', () => {
    it('includes the tenant timezone for self clock state', async () => {
      prisma.site.findFirst.mockResolvedValue({
        timezone: 'America/Los_Angeles',
      });
      prisma.attendanceEvent.findMany.mockResolvedValue([]);
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);

      const result = await service.getMyClock();

      expect(result).toEqual(expect.objectContaining({
        timezone: 'America/Los_Angeles',
      }));
    });
  });

  describe('getAttendance', () => {
    it('returns attendance events in range for OWNER/ADMIN', async () => {
      const events = [
        {
          id: 'evt-1',
          tenant_id: 'tenant-1',
          employee_id: 'emp-1',
          type: AttendanceEventType.CLOCK_IN,
          source: AttendanceEventSource.SELF,
          occurred_at: new Date('2026-08-22T08:00:00Z'),
          note: null,
          createdAt: new Date('2026-08-22T08:00:00Z'),
        },
      ];
      prisma.attendanceEvent.findMany.mockResolvedValue(events);

      const result = await service.getAttendance({
        from: '2026-08-01',
        to: '2026-08-22',
        employeeId: 'emp-1',
      });

      expect(identity.assertOwnerAdmin).toHaveBeenCalled();
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('evt-1');
    });

    it('throws BadRequestException if date range exceeds 31 days', async () => {
      await expect(
        service.getAttendance({
          from: '2026-07-01',
          to: '2026-08-22',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws BadRequestException if to date is before from date', async () => {
      await expect(
        service.getAttendance({
          from: '2026-08-22',
          to: '2026-08-01',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('getEmployeeClock', () => {
    it('returns the target employee current state independently of the selected history range', async () => {
      prisma.site.findFirst.mockResolvedValue({
        timezone: 'America/Los_Angeles',
      });
      prisma.employee.findFirst.mockResolvedValue({ id: 'emp-2' });
      prisma.attendanceEvent.findMany.mockResolvedValue([
        {
          id: 'evt-today',
          tenant_id: 'tenant-1',
          employee_id: 'emp-2',
          type: AttendanceEventType.PAUSE,
          source: AttendanceEventSource.SELF,
          occurred_at: new Date('2026-08-23T12:00:00Z'),
          note: null,
          createdAt: new Date('2026-08-23T12:00:00Z'),
        },
      ]);
      prisma.attendanceEvent.findFirst.mockResolvedValue({
        id: 'evt-current',
        tenant_id: 'tenant-1',
        employee_id: 'emp-2',
        type: AttendanceEventType.CLOCK_IN,
        source: AttendanceEventSource.MANAGER,
        occurred_at: new Date('2026-08-24T08:00:00Z'),
        note: null,
        createdAt: new Date('2026-08-24T08:00:00Z'),
      });

      const result = await service.getEmployeeClock('emp-2');

      expect(identity.assertOwnerAdmin).toHaveBeenCalled();
      expect(result.state).toBe('CLOCKED_IN');
      expect(result.lastEvent?.id).toBe('evt-current');
      expect(result.todayEvents[0]?.id).toBe('evt-today');
      expect(result).toEqual(expect.objectContaining({
        timezone: 'America/Los_Angeles',
      }));
      expect(prisma.employee.findFirst).toHaveBeenCalledWith({
        where: { id: 'emp-2', tenant_id: 'tenant-1', is_active: true },
        select: { id: true },
      });
    });
  });
});
