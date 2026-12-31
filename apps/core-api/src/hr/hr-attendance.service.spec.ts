import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AttendanceEventSource,
  AttendanceEventType,
  Prisma,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { AuditService } from '../audit/audit.service.js';
import { HrAttendanceService } from './hr-attendance.service.js';
import { HrIdentityService } from './hr-identity.service.js';

describe('HrAttendanceService', () => {
  let service: HrAttendanceService;
  let prisma: {
    $transaction: jest.Mock;
    $executeRaw: jest.Mock;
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
      findMany: jest.Mock;
    };
    employeeWorkSchedule: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
    };
    laborEntry: { findMany: jest.Mock; updateMany: jest.Mock };
    workshopTask: { updateMany: jest.Mock };
  };
  let identity: {
    resolveMe: jest.Mock;
    assertOwnerAdmin: jest.Mock;
    assertAttendanceReportReader: jest.Mock;
    isOwnerAdmin: jest.Mock;
  };
  let tenantContext: {
    getTenantId: jest.Mock;
  };
  let realtime: { emitEntityUpdated: jest.Mock };
  let audit: { recordTenantMutation: jest.Mock };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) =>
        cb(prisma),
      ),
      $executeRaw: jest.fn().mockResolvedValue(1),
      attendanceEvent: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
      },
      employee: {
        findFirst: jest.fn().mockResolvedValue({ id: 'emp-1' }),
        findMany: jest.fn().mockResolvedValue([{ id: 'emp-1' }]),
      },
      site: {
        findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
      },
      employeeLeaveBalance: {
        findFirst: jest.fn(),
      },
      leaveRequest: {
        aggregate: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      employeeWorkSchedule: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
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
      assertAttendanceReportReader: jest.fn(),
      isOwnerAdmin: jest.fn().mockReturnValue(true),
    };
    tenantContext = {
      getTenantId: jest.fn().mockResolvedValue('tenant-1'),
    };

    realtime = { emitEntityUpdated: jest.fn() };
    audit = { recordTenantMutation: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HrAttendanceService,
        { provide: PrismaService, useValue: prisma },
        { provide: HrIdentityService, useValue: identity },
        { provide: TenantContextService, useValue: tenantContext },
        { provide: DashboardRealtimeService, useValue: realtime },
        { provide: AuditService, useValue: audit },
        {
          provide: SiteContextService,
          useValue: {
            listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
          },
        },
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
    ])(
      '%s closes the open labor entry tenant-scoped and pauses the task',
      async (type) => {
        prisma.attendanceEvent.findFirst.mockResolvedValue({
          type: AttendanceEventType.CLOCK_IN,
        });
        prisma.attendanceEvent.create.mockResolvedValue(created(type));
        prisma.laborEntry.findMany.mockResolvedValue([
          {
            id: 'le-1',
            workshop_task_id: 'task-1',
            workshop_task: {
              title: 'Bremsbeläge vorne',
              workshop_order: { site_id: 'site-B' },
            },
          },
        ]);

        const result = await service.punchMe(type);

        // AUT-2319: the receipt names the paused task; the office sees a
        // dedicated reason instead of a manual-pause "OTHER".
        expect(result.pausedTasks).toEqual([
          { id: 'task-1', title: 'Bremsbeläge vorne' },
        ]);
        expect(
          prisma.laborEntry.updateMany.mock.calls[0][0].data.pause_reason,
        ).toBe('ATTENDANCE_PUNCH');

        expect(prisma.laborEntry.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              tenant_id: 'tenant-1',
              employee_id: 'emp-1',
              ended_at: null,
              started_at: { lte: expect.any(Date) },
            },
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
            where: expect.objectContaining({
              tenant_id: 'tenant-1',
              id: 'task-1',
            }),
            data: { status: 'PAUSED' },
          }),
        );
        expect(realtime.emitEntityUpdated).toHaveBeenCalledTimes(1);
        expect(realtime.emitEntityUpdated).toHaveBeenCalledWith('tenant-1', {
          type: 'WORKSHOP_TASK',
          action: 'UPDATED',
          entityId: 'task-1',
          siteId: 'site-B',
        });
      },
    );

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
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            employee_id: 'emp-1',
          }),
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

    it('second CLOCK_IN while CLOCKED_IN returns 409 with HR_ATTENDANCE_INVALID_TRANSITION and the current state (AUT-1380)', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue({
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: new Date('2026-08-22T08:00:00Z'),
      });

      const attempt = service.punchMe(AttendanceEventType.CLOCK_IN);
      await expect(attempt).rejects.toBeInstanceOf(ConflictException);
      await expect(attempt).rejects.toMatchObject({
        response: {
          code: 'HR_ATTENDANCE_INVALID_TRANSITION',
          currentState: 'CLOCKED_IN',
          since: '2026-08-22T08:00:00.000Z',
          employeeName: expect.any(String),
        },
      });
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

      const result = await service.punchMe(
        AttendanceEventType.PAUSE,
        'Lunch break',
      );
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
    const insertedRow = {
      id: 'evt-mgr-1',
      tenant_id: 'tenant-1',
      employee_id: 'emp-2',
      type: AttendanceEventType.CLOCK_OUT,
      source: AttendanceEventSource.MANAGER,
      occurred_at: new Date('2026-08-22T17:00:00Z'),
      note: 'Manager close',
      createdAt: new Date('2026-08-22T17:00:00Z'),
      corrects_event_id: null,
    };

    function windowOf(...rows: [AttendanceEventType, string][]) {
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);
      prisma.attendanceEvent.findMany.mockResolvedValueOnce(
        rows.map(([type, at], i) => ({
          id: `w-${i}`,
          type,
          occurred_at: new Date(at),
          createdAt: new Date(at),
        })),
      );
    }

    describe('closes open labor time (AUT-2316)', () => {
      beforeEach(() => {
        prisma.employee.findFirst.mockResolvedValue({
          id: 'emp-2',
          is_active: true,
        });
        prisma.attendanceEvent.create.mockResolvedValue(insertedRow);
        prisma.attendanceEvent.findMany.mockResolvedValue([]);
      });

      it.each([
        AttendanceEventType.CLOCK_OUT,
        AttendanceEventType.PAUSE,
        AttendanceEventType.DOCTOR,
      ])(
        '%s closes the open labor entry tenant-scoped and pauses the task',
        async (type) => {
          windowOf([AttendanceEventType.CLOCK_IN, '2026-08-22T08:00:00Z']);
          prisma.laborEntry.findMany.mockResolvedValue([
            {
              id: 'le-1',
              workshop_task_id: 'task-1',
              workshop_task: {
                title: 'Bremsbeläge vorne',
                workshop_order: { site_id: 'site-B' },
              },
            },
          ]);

          await service.punchEmployee({
            employeeId: 'emp-2',
            type,
            occurredAt: '2026-08-22T17:00:00Z',
            note: 'Manager close',
          });

          expect(prisma.laborEntry.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
              where: {
                tenant_id: 'tenant-1',
                employee_id: 'emp-2',
                ended_at: null,
                started_at: { lte: expect.any(Date) },
              },
            }),
          );
          const update = prisma.laborEntry.updateMany.mock.calls[0][0];
          expect(update.where).toEqual({
            id: 'le-1',
            tenant_id: 'tenant-1',
            ended_at: null,
          });
          expect(update.data.ended_at).toEqual(
            new Date('2026-08-22T17:00:00Z'),
          );
          expect(prisma.workshopTask.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({
              where: expect.objectContaining({
                tenant_id: 'tenant-1',
                id: 'task-1',
              }),
              data: { status: 'PAUSED' },
            }),
          );
          expect(realtime.emitEntityUpdated).toHaveBeenCalledWith('tenant-1', {
            type: 'WORKSHOP_TASK',
            action: 'UPDATED',
            entityId: 'task-1',
            siteId: 'site-B',
          });
        },
      );

      it('backdated CLOCK_OUT with a later CLOCK_IN leaves running labor time untouched', async () => {
        windowOf(
          [AttendanceEventType.CLOCK_IN, '2026-08-21T08:00:00Z'],
          [AttendanceEventType.PAUSE, '2026-08-21T12:00:00Z'],
          [AttendanceEventType.CLOCK_IN, '2026-08-22T07:30:00Z'],
        );
        prisma.laborEntry.findMany.mockResolvedValue([
          { id: 'le-1', workshop_task_id: 'task-1' },
        ]);

        await service.punchEmployee({
          employeeId: 'emp-2',
          type: AttendanceEventType.CLOCK_OUT,
          occurredAt: '2026-08-21T17:00:00Z',
          note: 'Backfill',
        });

        expect(prisma.laborEntry.findMany).not.toHaveBeenCalled();
        expect(prisma.laborEntry.updateMany).not.toHaveBeenCalled();
        expect(prisma.workshopTask.updateMany).not.toHaveBeenCalled();
        expect(realtime.emitEntityUpdated).not.toHaveBeenCalled();
      });

      it('only selects labor entries started at or before the punch time', async () => {
        windowOf([AttendanceEventType.CLOCK_IN, '2026-08-22T08:00:00Z']);
        prisma.laborEntry.findMany.mockResolvedValue([]);

        await service.punchEmployee({
          employeeId: 'emp-2',
          type: AttendanceEventType.CLOCK_OUT,
          occurredAt: '2026-08-22T17:00:00Z',
          note: 'Manager close',
        });

        expect(prisma.laborEntry.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              started_at: { lte: new Date('2026-08-22T17:00:00Z') },
            }),
          }),
        );
      });

      it('CLOCK_OUT without open labor entry writes no labor updates', async () => {
        windowOf([AttendanceEventType.CLOCK_IN, '2026-08-22T08:00:00Z']);
        prisma.laborEntry.findMany.mockResolvedValue([]);

        await service.punchEmployee({
          employeeId: 'emp-2',
          type: AttendanceEventType.CLOCK_OUT,
          occurredAt: '2026-08-22T17:00:00Z',
          note: 'Manager close',
        });

        expect(prisma.laborEntry.updateMany).not.toHaveBeenCalled();
        expect(prisma.workshopTask.updateMany).not.toHaveBeenCalled();
        expect(realtime.emitEntityUpdated).not.toHaveBeenCalled();
      });

      it('CLOCK_IN never touches labor entries', async () => {
        windowOf();
        await service.punchEmployee({
          employeeId: 'emp-2',
          type: AttendanceEventType.CLOCK_IN,
          occurredAt: '2026-08-22T08:00:00Z',
          note: 'Manager open',
        });
        expect(prisma.laborEntry.findMany).not.toHaveBeenCalled();
      });
    });

    it('creates attendance event with MANAGER source', async () => {
      prisma.employee.findFirst.mockResolvedValue({
        id: 'emp-2',
        is_active: true,
      });
      windowOf([AttendanceEventType.CLOCK_IN, '2026-08-22T08:00:00Z']);
      prisma.attendanceEvent.create.mockResolvedValue(insertedRow);
      prisma.attendanceEvent.findMany.mockResolvedValue([]);

      const result = await service.punchEmployee({
        employeeId: 'emp-2',
        type: AttendanceEventType.CLOCK_OUT,
        occurredAt: '2026-08-22T17:00:00Z',
        note: 'Manager close',
      });

      expect(identity.assertOwnerAdmin).toHaveBeenCalled();
      expect(prisma.attendanceEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: 'tenant-1',
          employee_id: 'emp-2',
          source: AttendanceEventSource.MANAGER,
          occurred_at: new Date('2026-08-22T17:00:00Z'),
          note: 'Manager close',
        }),
      });
      expect(result.event.id).toBe('evt-mgr-1');
      expect(audit.recordTenantMutation).toHaveBeenCalledTimes(1);
      expect(audit.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'AttendanceEvent',
          entityId: 'evt-mgr-1',
          source: 'ATTENDANCE_MANAGER_PUNCH',
          after: {
            type: AttendanceEventType.CLOCK_OUT,
            occurred_at: '2026-08-22T17:00:00.000Z',
            employee_id: 'emp-2',
            reason: 'Manager close',
          },
        }),
        expect.anything(),
      );
    });

    it('writes one audit entry for a punch without occurredAt and none when it fails', async () => {
      prisma.employee.findFirst.mockResolvedValue({
        id: 'emp-2',
        name: 'Grace',
        is_active: true,
      });
      windowOf([AttendanceEventType.CLOCK_IN, '2026-08-22T08:00:00Z']);
      prisma.attendanceEvent.create.mockResolvedValue({
        ...insertedRow,
        type: AttendanceEventType.PAUSE,
        note: null,
      });
      prisma.attendanceEvent.findMany.mockResolvedValue([]);

      await service.punchEmployee({
        employeeId: 'emp-2',
        type: AttendanceEventType.PAUSE,
      });
      expect(audit.recordTenantMutation).toHaveBeenCalledTimes(1);
      expect(audit.recordTenantMutation.mock.calls[0][0]).toMatchObject({
        source: 'ATTENDANCE_MANAGER_PUNCH',
        after: { type: AttendanceEventType.PAUSE, reason: null },
      });

      audit.recordTenantMutation.mockClear();
      prisma.attendanceEvent.create.mockRejectedValue(new Error('db down'));
      windowOf([AttendanceEventType.CLOCK_IN, '2026-08-22T08:00:00Z']);
      await expect(
        service.punchEmployee({
          employeeId: 'emp-2',
          type: AttendanceEventType.PAUSE,
        }),
      ).rejects.toThrow('db down');
      expect(audit.recordTenantMutation).not.toHaveBeenCalled();
    });

    it('accepts the missing CLOCK_OUT of yesterday although the employee clocked in today', async () => {
      prisma.employee.findFirst.mockResolvedValue({
        id: 'emp-2',
        is_active: true,
      });
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);
      prisma.attendanceEvent.findMany
        .mockResolvedValueOnce([
          {
            id: 'w-0',
            type: AttendanceEventType.CLOCK_IN,
            occurred_at: new Date('2026-08-21T05:30:00Z'),
            createdAt: new Date('2026-08-21T05:30:00Z'),
          },
          {
            id: 'w-1',
            type: AttendanceEventType.CLOCK_IN,
            occurred_at: new Date('2026-08-22T05:00:00Z'),
            createdAt: new Date('2026-08-22T05:00:00Z'),
          },
        ])
        .mockResolvedValue([]);
      prisma.attendanceEvent.create.mockResolvedValue(insertedRow);

      await expect(
        service.punchEmployee({
          employeeId: 'emp-2',
          type: AttendanceEventType.CLOCK_OUT,
          occurredAt: '2026-08-21T14:30:00Z',
          note: 'Forgot to clock out',
        }),
      ).resolves.toMatchObject({ event: { id: 'evt-mgr-1' } });
    });

    it('answers a stale manager punch without a time with HR_ATTENDANCE_INVALID_TRANSITION (AUT-1380)', async () => {
      prisma.employee.findFirst.mockResolvedValue({
        id: 'emp-2',
        name: 'Sabine Kern',
        is_active: true,
      });
      windowOf([AttendanceEventType.CLOCK_IN, '2026-08-22T08:00:00Z']);

      await expect(
        service.punchEmployee({
          employeeId: 'emp-2',
          type: AttendanceEventType.CLOCK_IN,
        }),
      ).rejects.toMatchObject({
        status: 409,
        response: {
          code: 'HR_ATTENDANCE_INVALID_TRANSITION',
          employeeName: 'Sabine Kern',
          currentState: 'CLOCKED_IN',
          since: '2026-08-22T08:00:00.000Z',
        },
      });
      expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
    });

    it('rejects an entry that breaks the sequence with ATTENDANCE_SEQUENCE_INVALID', async () => {
      prisma.employee.findFirst.mockResolvedValue({
        id: 'emp-2',
        is_active: true,
      });
      windowOf([AttendanceEventType.CLOCK_IN, '2026-08-22T08:00:00Z']);

      await expect(
        service.punchEmployee({
          employeeId: 'emp-2',
          type: AttendanceEventType.CLOCK_OUT,
          occurredAt: '2026-08-22T07:59:59Z',
          note: 'too early',
        }),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'ATTENDANCE_SEQUENCE_INVALID' },
      });
      expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
    });

    it('requires a note for a manual time and rejects blank notes', async () => {
      prisma.employee.findFirst.mockResolvedValue({
        id: 'emp-2',
        is_active: true,
      });

      await expect(
        service.punchEmployee({
          employeeId: 'emp-2',
          type: AttendanceEventType.CLOCK_OUT,
          occurredAt: '2026-08-22T17:00:00Z',
          note: '   ',
        }),
      ).rejects.toMatchObject({
        status: 400,
        response: { code: 'ATTENDANCE_NOTE_REQUIRED' },
      });
    });

    it('rejects a manager punch without occurredAt when a later event exists (AUT-1375)', async () => {
      prisma.employee.findFirst.mockResolvedValue({
        id: 'emp-2',
        is_active: true,
      });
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
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            employee_id: 'emp-2',
          }),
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
    describe('inactive employees (AUT-2590)', () => {
      beforeEach(() => {
        prisma.employee.findFirst.mockResolvedValue({
          id: 'emp-2',
          name: 'Test',
          is_active: false,
        });
        prisma.attendanceEvent.create.mockResolvedValue(insertedRow);
        prisma.attendanceEvent.findMany.mockResolvedValue([]);
      });

      it('lets an admin clock out an inactive employee with an open shift', async () => {
        windowOf([AttendanceEventType.CLOCK_IN, '2026-08-22T08:00:00Z']);
        prisma.laborEntry.findMany.mockResolvedValue([]);

        await service.punchEmployee({
          employeeId: 'emp-2',
          type: AttendanceEventType.CLOCK_OUT,
          occurredAt: '2026-08-22T17:00:00Z',
          note: 'Altbestand schließen',
        });

        expect(prisma.employee.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 'emp-2', tenant_id: 'tenant-1' },
          }),
        );
        expect(prisma.attendanceEvent.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              tenant_id: 'tenant-1',
              employee_id: 'emp-2',
              type: AttendanceEventType.CLOCK_OUT,
              source: AttendanceEventSource.MANAGER,
              occurred_at: new Date('2026-08-22T17:00:00Z'),
              note: 'Altbestand schließen',
            }),
          }),
        );
      });

      it('refuses CLOCK_IN for an inactive employee', async () => {
        await expect(
          service.punchEmployee({
            employeeId: 'emp-2',
            type: AttendanceEventType.CLOCK_IN,
          }),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
      });

      it('reads the clock of an inactive employee', async () => {
        prisma.attendanceEvent.findFirst.mockResolvedValue({
          id: 'evt-open',
          tenant_id: 'tenant-1',
          employee_id: 'emp-2',
          type: AttendanceEventType.CLOCK_IN,
          source: AttendanceEventSource.MANAGER,
          occurred_at: new Date('2026-08-22T08:00:00Z'),
          note: null,
          createdAt: new Date('2026-08-22T08:00:00Z'),
        });

        await expect(service.getEmployeeClock('emp-2')).resolves.toMatchObject({
          state: 'CLOCKED_IN',
          lastEvent: expect.objectContaining({ id: 'evt-open' }),
        });
        expect(prisma.employee.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 'emp-2', tenant_id: 'tenant-1' },
          }),
        );
      });
    });

    describe('future occurredAt', () => {
      beforeEach(() => {
        jest.useFakeTimers().setSystemTime(new Date('2026-08-22T10:00:00Z'));
        prisma.employee.findFirst.mockResolvedValue({
          id: 'emp-2',
          is_active: true,
        });
        prisma.attendanceEvent.findFirst.mockResolvedValue(null);
        prisma.attendanceEvent.findMany.mockResolvedValue([]);
      });
      afterEach(() => jest.useRealTimers());

      it('rejects occurredAt beyond the tolerance with a coded 400 and stores nothing', async () => {
        const call = service.punchEmployee({
          employeeId: 'emp-2',
          type: AttendanceEventType.CLOCK_IN,
          occurredAt: '2026-08-22T10:02:01Z',
          note: 'x',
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
      ])(
        'compares offset timestamp %s as an instant (accepted: %s)',
        async (occurredAt, accepted) => {
          prisma.attendanceEvent.create.mockResolvedValue({
            id: 'e1',
            type: AttendanceEventType.CLOCK_IN,
            source: 'MANAGER',
            occurred_at: new Date(occurredAt),
            note: 'x',
          });
          const call = service.punchEmployee({
            employeeId: 'emp-2',
            type: AttendanceEventType.CLOCK_IN,
            occurredAt,
            note: 'x',
          });
          if (accepted) {
            await expect(call).resolves.toMatchObject({ event: { id: 'e1' } });
          } else {
            await expect(call).rejects.toMatchObject({
              response: { code: 'HR_ATTENDANCE_OCCURRED_AT_IN_FUTURE' },
            });
            expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
          }
        },
      );
    });
  });

  describe('serializable retry (AUT-2237)', () => {
    const p2034 = () =>
      new Prisma.PrismaClientKnownRequestError('write conflict', {
        code: 'P2034',
        clientVersion: '7.0.0',
      });
    const row = (type: AttendanceEventType) => ({
      id: 'evt-r',
      tenant_id: 'tenant-1',
      employee_id: 'emp-1',
      type,
      source: AttendanceEventSource.SELF,
      occurred_at: new Date(),
      note: null,
      createdAt: new Date(),
    });

    /** Runs the body on every attempt, then aborts the first `failures` attempts with P2034. */
    function failTransaction(failures: number) {
      let calls = 0;
      prisma.$transaction.mockImplementation(
        async (cb: (tx: any) => Promise<any>) => {
          calls++;
          const result = await cb(prisma);
          if (calls <= failures) {
            throw p2034();
          }
          return result;
        },
      );
    }

    it('punchMe retries after P2034 and succeeds', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);
      prisma.attendanceEvent.create.mockResolvedValue(
        row(AttendanceEventType.CLOCK_IN),
      );
      failTransaction(1);

      const result = await service.punchMe(AttendanceEventType.CLOCK_IN);

      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      expect(result.event.id).toBe('evt-r');
    });

    it('punchMe returns the business error of the second attempt', async () => {
      prisma.attendanceEvent.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ type: AttendanceEventType.CLOCK_IN });
      prisma.attendanceEvent.create.mockResolvedValue(
        row(AttendanceEventType.CLOCK_IN),
      );
      failTransaction(1);

      await expect(
        service.punchMe(AttendanceEventType.CLOCK_IN),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    });

    it('punchMe answers 409 after three P2034 attempts', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);
      prisma.attendanceEvent.create.mockResolvedValue(
        row(AttendanceEventType.CLOCK_IN),
      );
      failTransaction(3);

      await expect(
        service.punchMe(AttendanceEventType.CLOCK_IN),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.$transaction).toHaveBeenCalledTimes(3);
    });

    it('does not emit a paused-task event for an order without a site (no tenant-wide fallback)', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue({
        type: AttendanceEventType.CLOCK_IN,
      });
      prisma.attendanceEvent.create.mockResolvedValue(
        row(AttendanceEventType.CLOCK_OUT),
      );
      prisma.laborEntry.findMany.mockResolvedValue([
        {
          id: 'le-a',
          workshop_task_id: 'task-a',
          workshop_task: { title: 'A', workshop_order: { site_id: null } },
        },
      ]);

      const result = await service.punchMe(AttendanceEventType.CLOCK_OUT);

      expect(result.pausedTasks).toEqual([{ id: 'task-a', title: 'A' }]);
      expect(realtime.emitEntityUpdated).not.toHaveBeenCalled();
    });

    it('punchMe emits realtime events only for the successful attempt', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue({
        type: AttendanceEventType.CLOCK_IN,
      });
      prisma.attendanceEvent.create.mockResolvedValue(
        row(AttendanceEventType.CLOCK_OUT),
      );
      prisma.laborEntry.findMany
        .mockResolvedValueOnce([
          {
            id: 'le-a',
            workshop_task_id: 'task-a',
            workshop_task: {
              title: 'A',
              workshop_order: { site_id: 'site-B' },
            },
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'le-b',
            workshop_task_id: 'task-b',
            workshop_task: {
              title: 'B',
              workshop_order: { site_id: 'site-B' },
            },
          },
        ]);
      failTransaction(1);

      await service.punchMe(AttendanceEventType.CLOCK_OUT);

      expect(realtime.emitEntityUpdated).toHaveBeenCalledTimes(1);
      expect(realtime.emitEntityUpdated).toHaveBeenCalledWith('tenant-1', {
        type: 'WORKSHOP_TASK',
        action: 'UPDATED',
        entityId: 'task-b',
        siteId: 'site-B',
      });
    });

    it('punchMe does not retry non-retryable errors', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue({
        type: AttendanceEventType.CLOCK_IN,
      });

      await expect(
        service.punchMe(AttendanceEventType.CLOCK_IN),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('punchEmployee retries after P2034 and succeeds', async () => {
      prisma.employee.findFirst.mockResolvedValue({
        id: 'emp-2',
        is_active: true,
      });
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);
      prisma.attendanceEvent.findMany.mockResolvedValue([]);
      prisma.attendanceEvent.create.mockResolvedValue({
        ...row(AttendanceEventType.CLOCK_IN),
        id: 'evt-mgr-r',
        employee_id: 'emp-2',
        source: AttendanceEventSource.MANAGER,
      });
      failTransaction(1);

      const result = await service.punchEmployee({
        employeeId: 'emp-2',
        type: AttendanceEventType.CLOCK_IN,
      });

      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      expect(result.event.id).toBe('evt-mgr-r');
    });

    it('punchEmployee answers 409 after three P2034 attempts', async () => {
      prisma.employee.findFirst.mockResolvedValue({
        id: 'emp-2',
        is_active: true,
      });
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);
      prisma.attendanceEvent.findMany.mockResolvedValue([]);
      prisma.attendanceEvent.create.mockResolvedValue(
        row(AttendanceEventType.CLOCK_IN),
      );
      failTransaction(3);

      await expect(
        service.punchEmployee({
          employeeId: 'emp-2',
          type: AttendanceEventType.CLOCK_IN,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.$transaction).toHaveBeenCalledTimes(3);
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
      // AUT-1425: remaining leave counts open requests as reserved.
      expect(
        prisma.leaveRequest.aggregate.mock.calls[0][0].where.status,
      ).toEqual({ in: ['BOOKED', 'REQUESTED'] });
    });

    it('AUT-1433: sums only VACATION bookings for the remaining leave', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);
      prisma.employeeLeaveBalance.findFirst.mockResolvedValue(null);
      prisma.leaveRequest.aggregate.mockResolvedValue({
        _sum: { minutes_charged: null },
      });

      await service.getMeProfile();

      expect(prisma.leaveRequest.aggregate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: expect.any(String),
            status: { in: ['BOOKED', 'REQUESTED'] },
            leave_type: 'VACATION',
          }),
        }),
      );
    });

    it('returns the average workday of the current schedule, 0 (unknown) without any schedule', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);
      prisma.employeeLeaveBalance.findFirst.mockResolvedValue(null);
      prisma.leaveRequest.aggregate.mockResolvedValue({
        _sum: { minutes_charged: null },
      });
      // First lookup: the employee's site for the timezone; then the schedule.
      prisma.employeeWorkSchedule.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          days: [
            {
              is_working: true,
              start_time: '08:00',
              end_time: '12:00',
              break_minutes: 0,
            },
          ],
        });

      expect((await service.getMeProfile()).averageWorkdayMinutes).toBe(240);
      prisma.employeeWorkSchedule.findFirst.mockResolvedValue(null);
      expect((await service.getMeProfile()).averageWorkdayMinutes).toBe(0);
    });

    it('uses the earliest future schedule when no version is effective yet', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);
      prisma.employeeLeaveBalance.findFirst.mockResolvedValue(null);
      prisma.leaveRequest.aggregate.mockResolvedValue({
        _sum: { minutes_charged: null },
      });
      // Site lookup, then no version effective yet, then the future one.
      prisma.employeeWorkSchedule.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          days: [
            {
              is_working: true,
              start_time: '07:30',
              end_time: '16:30',
              break_minutes: 30,
            },
          ],
        });

      expect((await service.getMeProfile()).averageWorkdayMinutes).toBe(510);
    });
  });

  describe('getMeProfile hire date', () => {
    it('reports zero remaining leave when the hire date lies after the current year', async () => {
      prisma.site.findFirst.mockResolvedValue({ timezone: 'Europe/Vienna' });
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);
      prisma.employeeLeaveBalance.findFirst.mockResolvedValue(null);
      prisma.leaveRequest.aggregate.mockResolvedValue({
        _sum: { minutes_charged: null },
      });
      identity.resolveMe.mockResolvedValue({
        id: 'emp-1',
        name: 'Future Hire',
        role: 'MECHANIC',
        hired_on: new Date(Date.UTC(new Date().getUTCFullYear() + 2, 0, 4)),
        annual_leave_minutes: 12000,
      });

      const result = await service.getMeProfile();

      expect(result.remainingLeaveMinutes).toBe(0);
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

      expect(result).toEqual(
        expect.objectContaining({
          timezone: 'America/Los_Angeles',
        }),
      );
    });
  });

  describe('getAttendanceDayTotals (AUT-2997)', () => {
    const row = (type: AttendanceEventType, iso: string) => ({
      employee_id: 'emp-1',
      type,
      occurred_at: new Date(iso),
    });

    it('returns the night shift per day (2:00 h / 5:30 h) and scopes every query to the tenant', async () => {
      prisma.attendanceEvent.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          row(AttendanceEventType.CLOCK_IN, '2026-12-08T21:00:00Z'),
          row(AttendanceEventType.PAUSE, '2026-12-09T01:00:00Z'),
          row(AttendanceEventType.CLOCK_IN, '2026-12-09T01:30:00Z'),
          row(AttendanceEventType.CLOCK_OUT, '2026-12-09T05:00:00Z'),
        ])
        .mockResolvedValueOnce([]);

      const result = await service.getAttendanceDayTotals({
        from: '2026-12-01',
        to: '2026-12-31',
      });

      expect(result).toEqual([
        expect.objectContaining({
          employeeId: 'emp-1',
          day: '2026-12-08',
          workMinutes: 120,
          breakMissing: false,
          incomplete: false,
        }),
        expect.objectContaining({
          employeeId: 'emp-1',
          day: '2026-12-09',
          workMinutes: 330,
          pauseMinutes: 30,
          breakMissing: false,
          incomplete: false,
        }),
      ]);
      expect(prisma.attendanceEvent.findMany).toHaveBeenCalledTimes(3);
      for (const [args] of prisma.attendanceEvent.findMany.mock.calls) {
        expect(args.where).toEqual(
          expect.objectContaining({ tenant_id: 'tenant-1' }),
        );
      }
    });

    it('gives each month its share when the carry-in or the next event comes from outside the range (month change)', async () => {
      // Shift 31.12. 22:00 - 01.01. 06:00 Vienna.
      const clockIn = row(AttendanceEventType.CLOCK_IN, '2026-12-31T21:00:00Z');
      const clockOut = row(
        AttendanceEventType.CLOCK_OUT,
        '2027-01-01T05:00:00Z',
      );

      // January: the CLOCK_IN is the carry-in (before query), the CLOCK_OUT lies inside.
      prisma.attendanceEvent.findMany
        .mockResolvedValueOnce([clockIn])
        .mockResolvedValueOnce([clockOut])
        .mockResolvedValueOnce([]);
      const january = await service.getAttendanceDayTotals({
        from: '2027-01-01',
        to: '2027-01-31',
      });
      expect(january).toEqual([
        expect.objectContaining({
          day: '2027-01-01',
          workMinutes: 360,
          breakMissing: false,
          incomplete: false,
        }),
      ]);

      // December: the CLOCK_IN lies inside, the CLOCK_OUT is the first event after the range (after query).
      prisma.attendanceEvent.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([clockIn])
        .mockResolvedValueOnce([clockOut]);
      const december = await service.getAttendanceDayTotals({
        from: '2026-12-01',
        to: '2026-12-31',
      });
      expect(december).toEqual([
        expect.objectContaining({
          day: '2026-12-31',
          workMinutes: 120,
          breakMissing: false,
          incomplete: false,
        }),
      ]);
    });

    it('answers an empty range with an empty list', async () => {
      prisma.attendanceEvent.findMany.mockResolvedValue([]);
      await expect(
        service.getAttendanceDayTotals({
          from: '2026-12-01',
          to: '2026-12-31',
        }),
      ).resolves.toEqual([]);
    });

    it('rejects ranges over 31 days and inverted ranges with 400', async () => {
      await expect(
        service.getAttendanceDayTotals({
          from: '2026-12-01',
          to: '2027-01-15',
        }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        service.getAttendanceDayTotals({
          from: '2026-12-05',
          to: '2026-12-01',
        }),
      ).rejects.toMatchObject({ status: 400 });
      expect(prisma.attendanceEvent.findMany).not.toHaveBeenCalled();
    });

    it('is limited to report readers', async () => {
      identity.assertAttendanceReportReader.mockImplementation(() => {
        throw new ForbiddenException();
      });
      await expect(
        service.getAttendanceDayTotals({
          from: '2026-12-01',
          to: '2026-12-31',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('getAttendanceSummary', () => {
    it('answers an unknown employee with 404 ATTENDANCE_EMPLOYEE_NOT_FOUND inside the tenant scope', async () => {
      prisma.employee.findFirst.mockResolvedValue(null);

      await expect(
        service.getAttendanceSummary({
          employeeId: 'emp-x',
          day: '2026-12-08',
        }),
      ).rejects.toMatchObject({
        status: 404,
        response: { code: 'ATTENDANCE_EMPLOYEE_NOT_FOUND' },
      });
      expect(prisma.employee.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'emp-x', tenant_id: 'tenant-1' },
        }),
      );
      expect(prisma.attendanceEvent.findMany).not.toHaveBeenCalled();
    });

    it.each(['2026-13-01', '2026-02-30', 'abc', '2026-1-1'])(
      'rejects day %s with 400 ATTENDANCE_DAY_INVALID',
      async (day) => {
        await expect(
          service.getAttendanceSummary({ employeeId: 'emp-1', day }),
        ).rejects.toMatchObject({
          status: 400,
          response: { code: 'ATTENDANCE_DAY_INVALID' },
        });
        expect(prisma.attendanceEvent.findMany).not.toHaveBeenCalled();
      },
    );

    it('returns all-zero totals for a day without events', async () => {
      prisma.attendanceEvent.findMany.mockResolvedValue([]);

      const result = await service.getAttendanceSummary({
        employeeId: 'emp-1',
        day: '2026-12-08',
      });

      expect(result).toEqual({
        workMinutes: 0,
        pauseMinutes: 0,
        doctorMinutes: 0,
        runningSince: null,
        breakMissing: false,
        leaveDayPart: null,
        leaveConflict: false,
      });
    });

    it('scopes the query to tenant, employee and the tenant-local day and returns totals', async () => {
      prisma.site.findFirst.mockResolvedValue({ timezone: 'Europe/Vienna' });
      prisma.attendanceEvent.findMany.mockResolvedValue([
        {
          type: AttendanceEventType.CLOCK_IN,
          occurred_at: new Date('2026-12-05T06:20:00Z'),
        },
        {
          type: AttendanceEventType.PAUSE,
          occurred_at: new Date('2026-12-05T11:00:00Z'),
        },
        {
          type: AttendanceEventType.CLOCK_IN,
          occurred_at: new Date('2026-12-05T11:30:00Z'),
        },
        {
          type: AttendanceEventType.CLOCK_OUT,
          occurred_at: new Date('2026-12-05T16:00:00Z'),
        },
      ]);

      const result = await service.getAttendanceSummary({
        employeeId: 'emp-1',
        day: '2026-12-05',
      });

      expect(prisma.attendanceEvent.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            employee_id: 'emp-1',
            occurred_at: {
              gte: new Date('2026-12-04T23:00:00Z'),
              lt: new Date('2026-12-05T23:00:00Z'),
            },
          }),
        }),
      );
      expect(result.workMinutes).toBe(550);
      expect(result.pauseMinutes).toBe(30);
    });
  });

  describe('shifts over midnight and long shifts (AUT-2589)', () => {
    type Row = { id: string; type: AttendanceEventType; at: string };
    const row = (id: string, type: AttendanceEventType, at: string): Row => ({
      id,
      type,
      at,
    });

    /** In-memory events answering the time filters of findFirst/findMany like the database. */
    function store(rows: Row[]) {
      const select = (where: any, desc: boolean) =>
        rows
          .map((r) => ({
            id: r.id,
            type: r.type,
            employee_id: 'emp-1',
            occurred_at: new Date(r.at),
            createdAt: new Date(r.at),
          }))
          .filter((r) => {
            const f = where.occurred_at ?? {};
            return (
              (!f.gte || r.occurred_at >= f.gte) &&
              (!f.gt || r.occurred_at > f.gt) &&
              (!f.lt || r.occurred_at < f.lt) &&
              (!f.lte || r.occurred_at <= f.lte) &&
              (!where.type || r.type === where.type)
            );
          })
          .sort(
            (a, b) =>
              (desc ? -1 : 1) *
              (a.occurred_at.getTime() - b.occurred_at.getTime()),
          );
      prisma.attendanceEvent.findMany.mockImplementation(async (args: any) =>
        select(args.where, false),
      );
      prisma.attendanceEvent.findFirst.mockImplementation(async (args: any) => {
        const desc = args.orderBy?.[0]?.occurred_at === 'desc';
        return select(args.where, desc)[0] ?? null;
      });
    }
    const Type = AttendanceEventType;

    it('cuts 23:30-02:00 Vienna at midnight: 30 min on the start day, 120 min on the next', async () => {
      store([
        row('a', Type.CLOCK_IN, '2026-12-13T22:30:00Z'),
        row('b', Type.CLOCK_OUT, '2026-12-14T01:00:00Z'),
      ]);
      const first = await service.getAttendanceSummary({
        employeeId: 'emp-1',
        day: '2026-12-13',
      });
      const second = await service.getAttendanceSummary({
        employeeId: 'emp-1',
        day: '2026-12-14',
      });
      expect(first.workMinutes).toBe(30);
      expect(second.workMinutes).toBe(120);
    });

    it('/hr/me/clock counts a running shift over midnight from 00:00 and shows its start', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-14T06:00:00Z') });
      try {
        store([row('a', Type.CLOCK_IN, '2026-12-13T22:30:00Z')]);
        const clock = await service.getMyClock();
        expect(clock.state).toBe('CLOCKED_IN');
        expect(clock.summary.workMinutes).toBe(7 * 60);
        expect(clock.summary.runningSince).toEqual(
          new Date('2026-12-13T22:30:00Z'),
        );
      } finally {
        jest.useRealTimers();
      }
    });

    describe('punchEmployee shift length', () => {
      const punchOut = (hours: number, extraMinutes = 0) => {
        const inAt = new Date('2026-11-10T08:00:00Z');
        const outAt = new Date(
          inAt.getTime() + hours * 3_600_000 + extraMinutes * 60_000,
        );
        store([row('a', Type.CLOCK_IN, inAt.toISOString())]);
        prisma.employee.findFirst.mockResolvedValue({
          id: 'emp-1',
          name: 'Ada',
          is_active: true,
        });
        prisma.attendanceEvent.create.mockImplementation(
          async ({ data }: any) => ({
            id: 'new',
            createdAt: data.occurred_at,
            corrects_event_id: null,
            ...data,
          }),
        );
        return service.punchEmployee({
          employeeId: 'emp-1',
          type: Type.CLOCK_OUT,
          occurredAt: outAt.toISOString(),
          note: 'Nachtrag',
        });
      };

      it('rejects a 27 h shift with ATTENDANCE_SHIFT_TOO_LONG (400)', async () => {
        await expect(punchOut(27)).rejects.toMatchObject({
          status: 400,
          response: { code: 'ATTENDANCE_SHIFT_TOO_LONG', field: 'occurredAt' },
        });
        expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
      });

      it('rejects exactly 24 h + 1 min, accepts exactly 24 h (flagged, not blocked)', async () => {
        await expect(punchOut(24, 1)).rejects.toMatchObject({ status: 400 });
        const ok = await punchOut(24);
        expect(ok.event.needsReview).toBe(true);
      });

      it('saves 12 h + 1 min with needsReview true and 10 h without the flag', async () => {
        expect((await punchOut(12, 1)).event.needsReview).toBe(true);
        expect((await punchOut(10)).event.needsReview).toBe(false);
      });

      it('applies a configured threshold (10 h)', async () => {
        process.env.ATTENDANCE_REVIEW_THRESHOLD_HOURS = '10';
        try {
          expect((await punchOut(10, 1)).event.needsReview).toBe(true);
          expect((await punchOut(9)).event.needsReview).toBe(false);
        } finally {
          delete process.env.ATTENDANCE_REVIEW_THRESHOLD_HOURS;
        }
      });
    });

    it('still saves an entry before an already stored 27 h shift', async () => {
      store([
        row('x', Type.CLOCK_IN, '2026-11-03T06:00:00Z'),
        row('a', Type.CLOCK_IN, '2026-11-10T06:00:00Z'),
        row('b', Type.CLOCK_OUT, '2026-11-11T09:00:00Z'),
      ]);
      prisma.employee.findFirst.mockResolvedValue({
        id: 'emp-1',
        name: 'Ada',
        is_active: true,
      });
      prisma.attendanceEvent.create.mockImplementation(
        async ({ data }: any) => ({
          id: 'new',
          createdAt: data.occurred_at,
          corrects_event_id: null,
          ...data,
        }),
      );
      const res = await service.punchEmployee({
        employeeId: 'emp-1',
        type: Type.CLOCK_OUT,
        occurredAt: '2026-11-03T14:00:00.000Z',
        note: 'Nachtrag',
      });
      expect(res.event.id).toBe('new');
    });

    it('getAttendance flags both entries of a shift over 12 h', async () => {
      store([
        row('a', Type.CLOCK_IN, '2026-11-10T06:00:00Z'),
        row('b', Type.CLOCK_OUT, '2026-11-10T19:00:00Z'),
        row('c', Type.CLOCK_IN, '2026-11-11T06:00:00Z'),
        row('d', Type.CLOCK_OUT, '2026-11-11T10:00:00Z'),
      ]);
      const list = await service.getAttendance({
        from: '2026-11-10',
        to: '2026-11-11',
      });
      expect(list.map((e) => [e.id, e.needsReview])).toEqual([
        ['a', true],
        ['b', true],
        ['c', false],
        ['d', false],
      ]);
    });
  });

  describe('getAttendanceSummary access', () => {
    it('rejects non-managers before querying any events', async () => {
      identity.assertOwnerAdmin.mockImplementation(() => {
        throw new ForbiddenException('managers only');
      });

      await expect(
        service.getAttendanceSummary({
          employeeId: 'emp-1',
          day: '2026-12-05',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.attendanceEvent.findMany).not.toHaveBeenCalled();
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

      expect(identity.assertAttendanceReportReader).toHaveBeenCalled();
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('evt-1');
    });

    it.each([
      ['OWNER/ADMIN', true, 'Nachtrag'],
      ['ACCOUNTING', false, null],
    ])('returns the entry note to %s: %#', async (_role, admin, note) => {
      identity.isOwnerAdmin.mockReturnValue(admin);
      prisma.attendanceEvent.findMany.mockResolvedValue([
        {
          id: 'evt-1',
          tenant_id: 'tenant-1',
          employee_id: 'emp-1',
          type: AttendanceEventType.CLOCK_IN,
          source: AttendanceEventSource.SELF,
          occurred_at: new Date('2026-08-22T08:00:00Z'),
          note: 'Nachtrag',
          createdAt: new Date('2026-08-22T08:00:00Z'),
        },
      ]);

      const [event] = await service.getAttendance({
        from: '2026-08-01',
        to: '2026-08-22',
        employeeId: 'emp-1',
      });

      expect(event).toMatchObject({ id: 'evt-1', note });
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
      expect(result).toEqual(
        expect.objectContaining({
          timezone: 'America/Los_Angeles',
        }),
      );
      expect(prisma.employee.findFirst).toHaveBeenCalledWith({
        where: { id: 'emp-2', tenant_id: 'tenant-1' },
        select: { id: true },
      });
    });
  });

  describe('attendance on a vacation day (AUT-2685)', () => {
    const leave = (dayPart = 'FULL') => [{ id: 'leave-1', day_part: dayPart }];
    const created = {
      id: 'evt-leave',
      tenant_id: 'tenant-1',
      employee_id: 'emp-2',
      type: AttendanceEventType.CLOCK_IN,
      source: AttendanceEventSource.MANAGER,
      occurred_at: new Date(),
      note: 'Notdienst',
      createdAt: new Date(),
    };

    it('WHEN clocking in THEN only vacation is looked up as a block', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);
      prisma.leaveRequest.findMany.mockResolvedValue([]);
      prisma.attendanceEvent.create.mockResolvedValue({
        ...created,
        employee_id: 'emp-1',
      });

      await service.punchMe(AttendanceEventType.CLOCK_IN);

      expect(
        prisma.leaveRequest.findMany.mock.calls[0][0].where.leave_type,
      ).toBe('VACATION');
    });

    it('WHEN the day summary looks up absences THEN every type counts', async () => {
      prisma.leaveRequest.findMany.mockResolvedValue([]);
      prisma.attendanceEvent.findMany.mockResolvedValue([]);

      await service.getAttendanceSummary({
        employeeId: 'emp-1',
        day: '2026-12-05',
      });

      expect(
        prisma.leaveRequest.findMany.mock.calls[0][0].where.leave_type,
      ).toBeUndefined();
    });

    it('self CLOCK_IN on a BOOKED vacation day answers 409 ATTENDANCE_ON_LEAVE_DAY and stores nothing', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);
      prisma.leaveRequest.findMany.mockResolvedValue(leave());

      await expect(
        service.punchMe(AttendanceEventType.CLOCK_IN),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'ATTENDANCE_ON_LEAVE_DAY' },
      });
      expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
      expect(prisma.leaveRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            employee_id: 'emp-1',
            status: 'BOOKED',
          }),
        }),
      );
    });

    it('a cancelled, rejected or pending leave never blocks: the query only matches BOOKED', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);
      prisma.leaveRequest.findMany.mockResolvedValue([]);
      prisma.attendanceEvent.create.mockResolvedValue({
        ...created,
        employee_id: 'emp-1',
        source: AttendanceEventSource.SELF,
      });

      const result = await service.punchMe(AttendanceEventType.CLOCK_IN);

      expect(result.state).toBe('CLOCKED_IN');
      const where = prisma.leaveRequest.findMany.mock.calls[0][0].where;
      expect(where.status).toBe('BOOKED');
    });

    it.each([
      ['MORNING', '2026-12-14T08:00:00Z', false, '09:00 Vienna is inside it'],
      ['MORNING', '2026-12-14T12:00:00Z', true, '13:00 Vienna is outside it'],
      ['AFTERNOON', '2026-12-14T08:00:00Z', true, '09:00 Vienna is outside it'],
      ['AFTERNOON', '2026-12-14T12:00:00Z', false, '13:00 Vienna is inside it'],
    ])(
      'a %s half day: clock-in at %s allowed=%s (%s)',
      async (dayPart, now, allowed) => {
        prisma.attendanceEvent.findFirst.mockResolvedValue(null);
        prisma.leaveRequest.findMany.mockResolvedValue(leave(dayPart));
        prisma.attendanceEvent.create.mockResolvedValue({
          ...created,
          employee_id: 'emp-1',
        });
        jest.useFakeTimers({ now: new Date(now) });
        try {
          const result = service.punchMe(AttendanceEventType.CLOCK_IN);
          if (allowed) {
            await expect(result).resolves.toMatchObject({
              state: 'CLOCKED_IN',
            });
          } else {
            await expect(result).rejects.toMatchObject({
              response: { code: 'ATTENDANCE_ON_LEAVE_DAY' },
            });
          }
        } finally {
          jest.useRealTimers();
        }
      },
    );

    it.each([
      ['FULL', 'morning', true],
      ['FULL', 'afternoon', true],
      ['MORNING', 'morning', true],
      ['MORNING', 'afternoon', false],
      ['AFTERNOON', 'morning', false],
      ['AFTERNOON', 'afternoon', true],
    ])(
      'the day summary of %s leave with %s-only work: conflict=%s',
      async (dayPart, work, conflict) => {
        prisma.leaveRequest.findMany.mockResolvedValue(leave(dayPart));
        const [from, to] =
          work === 'morning'
            ? ['2026-12-05T06:00:00Z', '2026-12-05T09:00:00Z']
            : ['2026-12-05T12:00:00Z', '2026-12-05T15:00:00Z'];
        prisma.attendanceEvent.findMany.mockResolvedValue([
          { type: AttendanceEventType.CLOCK_IN, occurred_at: new Date(from) },
          { type: AttendanceEventType.CLOCK_OUT, occurred_at: new Date(to) },
        ]);

        const result = await service.getAttendanceSummary({
          employeeId: 'emp-1',
          day: '2026-12-05',
        });

        expect(result.workMinutes).toBe(180);
        expect(result.leaveConflict).toBe(conflict);
      },
    );

    it('a morning plus an afternoon booking count as one full leave day', async () => {
      prisma.leaveRequest.findMany.mockResolvedValue([
        { id: 'leave-1', day_part: 'MORNING' },
        { id: 'leave-2', day_part: 'AFTERNOON' },
      ]);
      prisma.attendanceEvent.findMany.mockResolvedValue([]);

      const result = await service.getAttendanceSummary({
        employeeId: 'emp-1',
        day: '2026-12-05',
      });

      expect(result.leaveDayPart).toBe('FULL');
    });

    it('CLOCK_OUT of a running shift stays possible on a vacation day', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue({
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: new Date(Date.now() - 3_600_000),
        createdAt: new Date(Date.now() - 3_600_000),
      });
      prisma.leaveRequest.findMany.mockResolvedValue(leave());
      prisma.attendanceEvent.create.mockResolvedValue({
        ...created,
        employee_id: 'emp-1',
        type: AttendanceEventType.CLOCK_OUT,
      });

      const result = await service.punchMe(AttendanceEventType.CLOCK_OUT);

      expect(result.state).toBe('CLOCKED_OUT');
    });

    it('ADMIN entry on a vacation day without a reason is rejected', async () => {
      prisma.employee.findFirst.mockResolvedValue({
        id: 'emp-2',
        is_active: true,
      });
      prisma.leaveRequest.findMany.mockResolvedValue(leave());

      await expect(
        service.punchEmployee({
          employeeId: 'emp-2',
          type: AttendanceEventType.CLOCK_IN,
          note: '  ',
        }),
      ).rejects.toMatchObject({
        status: 400,
        response: { code: 'ATTENDANCE_ON_LEAVE_DAY_REASON_REQUIRED' },
      });
      expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
      expect(audit.recordTenantMutation).not.toHaveBeenCalled();
    });

    it('ADMIN entry with a reason is saved and audited with ids only', async () => {
      prisma.employee.findFirst.mockResolvedValue({
        id: 'emp-2',
        name: 'Grace Hopper',
        is_active: true,
      });
      prisma.leaveRequest.findMany.mockResolvedValue(leave());
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);
      prisma.attendanceEvent.findMany.mockResolvedValue([]);
      prisma.attendanceEvent.create.mockResolvedValue(created);

      await service.punchEmployee({
        employeeId: 'emp-2',
        type: AttendanceEventType.CLOCK_IN,
        note: 'Notdienst',
      });

      expect(prisma.attendanceEvent.create).toHaveBeenCalled();
      expect(audit.recordTenantMutation).toHaveBeenCalledTimes(1);
      const params = audit.recordTenantMutation.mock.calls[0][0];
      expect(params).toMatchObject({
        entityType: 'AttendanceEvent',
        entityId: 'evt-leave',
        after: {
          employee_id: 'emp-2',
          leave_request_id: 'leave-1',
          type: AttendanceEventType.CLOCK_IN,
        },
      });
      const serialized = JSON.stringify(params);
      expect(serialized).not.toContain('Notdienst');
      expect(serialized).not.toContain('Grace');
    });

    it('ADMIN entry on a day without vacation writes the manager-punch audit, not the leave one', async () => {
      prisma.employee.findFirst.mockResolvedValue({
        id: 'emp-2',
        is_active: true,
      });
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);
      prisma.attendanceEvent.findMany.mockResolvedValue([]);
      prisma.attendanceEvent.create.mockResolvedValue(created);

      await service.punchEmployee({
        employeeId: 'emp-2',
        type: AttendanceEventType.CLOCK_IN,
      });

      expect(audit.recordTenantMutation).toHaveBeenCalledTimes(1);
      expect(audit.recordTenantMutation.mock.calls[0][0].source).toBe(
        'ATTENDANCE_MANAGER_PUNCH',
      );
    });

    it('the day summary flags vacation plus worked time as a conflict', async () => {
      prisma.leaveRequest.findMany.mockResolvedValue(leave());
      prisma.attendanceEvent.findMany.mockResolvedValue([
        {
          type: AttendanceEventType.CLOCK_IN,
          occurred_at: new Date('2026-12-05T06:00:00Z'),
        },
        {
          type: AttendanceEventType.CLOCK_OUT,
          occurred_at: new Date('2026-12-05T10:00:00Z'),
        },
      ]);

      const result = await service.getAttendanceSummary({
        employeeId: 'emp-1',
        day: '2026-12-05',
      });

      expect(result.workMinutes).toBe(240);
      expect(result.leaveDayPart).toBe('FULL');
      expect(result.leaveConflict).toBe(true);
    });

    it('the day summary shows no conflict without worked time or vacation', async () => {
      prisma.attendanceEvent.findMany.mockResolvedValue([]);
      prisma.leaveRequest.findMany.mockResolvedValue(leave());
      const onlyLeave = await service.getAttendanceSummary({
        employeeId: 'emp-1',
        day: '2026-12-05',
      });
      expect(onlyLeave.leaveConflict).toBe(false);
      expect(onlyLeave.leaveDayPart).toBe('FULL');

      prisma.leaveRequest.findMany.mockResolvedValue([]);
      const none = await service.getAttendanceSummary({
        employeeId: 'emp-1',
        day: '2026-12-05',
      });
      expect(none.leaveDayPart).toBeNull();
      expect(none.leaveConflict).toBe(false);
    });
  });
});
