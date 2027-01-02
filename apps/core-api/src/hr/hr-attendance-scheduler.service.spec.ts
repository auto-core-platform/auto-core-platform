import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AttendanceEventSource,
  AttendanceEventType,
  LaborPauseReason,
  Prisma,
} from '@prisma/client';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { cronJobLockTestStub } from '../scheduler/cron-job-lock.test-helpers.js';
import { HrAttendanceSchedulerService } from './hr-attendance-scheduler.service.js';

describe('HrAttendanceSchedulerService', () => {
  let service: HrAttendanceSchedulerService;
  let systemPrisma: {
    $transaction: Mock;
    $executeRaw: Mock;
    laborEntry: { updateMany: Mock };
    attendanceEvent: {
      groupBy: Mock;
      findMany: Mock;
      findFirst: Mock;
      create: Mock;
    };
  };

  beforeEach(async () => {
    systemPrisma = {
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(systemPrisma),
      ),
      $executeRaw: vi.fn().mockResolvedValue(1),
      laborEntry: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      attendanceEvent: {
        groupBy: vi.fn(),
        findMany: vi.fn(),
        findFirst: vi.fn(),
        create: vi.fn().mockResolvedValue({ id: 'evt-new' }),
      },
      ...cronJobLockTestStub(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HrAttendanceSchedulerService,
        { provide: SystemPrismaService, useValue: systemPrisma },
      ],
    }).compile();

    service = module.get<HrAttendanceSchedulerService>(
      HrAttendanceSchedulerService,
    );
  });

  it('AUT-2590: closes an inactive employee shift at its last event (no hours to 23:59) and keeps it needsReview', async () => {
    const lastEvent = new Date('2026-08-22T08:00:00Z');
    systemPrisma.attendanceEvent.groupBy.mockResolvedValue([
      {
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        _max: { occurred_at: lastEvent },
      },
    ]);
    systemPrisma.attendanceEvent.findMany.mockResolvedValue([
      {
        id: 'a1',
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: lastEvent,
      },
    ]);
    systemPrisma.attendanceEvent.findFirst.mockResolvedValue({
      type: AttendanceEventType.CLOCK_IN,
      occurred_at: lastEvent,
      employee: { is_active: false },
    });

    await service.run(new Date('2026-08-22T23:59:00Z'));

    expect(systemPrisma.attendanceEvent.create).toHaveBeenCalledTimes(1);
    const { data } = systemPrisma.attendanceEvent.create.mock.calls[0][0] as {
      data: Record<string, unknown>;
    };
    expect(data.source).toBe(AttendanceEventSource.AUTO_SHIFT_CLOSE);
    expect(data.occurred_at).toEqual(lastEvent);
    expect(data.occurred_at).not.toEqual(new Date('2026-08-22T23:59:00Z'));
    expect(String(data.note)).toContain('inaktiv');
  });

  it('inserts CLOCK_OUT AUTO_SHIFT_CLOSE when latest event is CLOCK_IN', async () => {
    const yesterdayMorning = new Date('2026-08-22T08:00:00Z');
    systemPrisma.attendanceEvent.groupBy.mockResolvedValue([
      {
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        _max: { occurred_at: yesterdayMorning },
      },
    ]);
    systemPrisma.attendanceEvent.findMany.mockResolvedValue([
      {
        id: 'a1',
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: yesterdayMorning,
      },
    ]);
    systemPrisma.attendanceEvent.findFirst.mockResolvedValue({
      type: AttendanceEventType.CLOCK_IN,
      occurred_at: yesterdayMorning,
    });

    const closeTime = new Date('2026-08-22T23:59:00Z');
    await service.run(closeTime);

    expect(systemPrisma.attendanceEvent.create).toHaveBeenCalledWith({
      data: {
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        type: AttendanceEventType.CLOCK_OUT,
        source: AttendanceEventSource.AUTO_SHIFT_CLOSE,
        occurred_at: closeTime,
      },
    });
  });

  it('ignores cancelled events when it looks for the latest event (AUT-1377)', async () => {
    systemPrisma.attendanceEvent.groupBy.mockResolvedValue([]);

    await service.run(new Date('2026-08-22T23:59:00Z'));

    expect(systemPrisma.attendanceEvent.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          voids_original: false,
          corrections: { none: { voids_original: true } },
        },
      }),
    );
  });

  it('inserts CLOCK_OUT AUTO_SHIFT_CLOSE when latest event is PAUSE or DOCTOR', async () => {
    systemPrisma.attendanceEvent.groupBy.mockResolvedValue([
      {
        tenant_id: 'tenant-2',
        employee_id: 'e2',
        _max: { occurred_at: new Date('2026-08-22T12:00:00Z') },
      },
      {
        tenant_id: 'tenant-1',
        employee_id: 'e3',
        _max: { occurred_at: new Date('2026-08-22T14:00:00Z') },
      },
    ]);
    systemPrisma.attendanceEvent.findMany.mockResolvedValue([
      {
        id: 'a2',
        tenant_id: 'tenant-2',
        employee_id: 'e2',
        type: AttendanceEventType.PAUSE,
        occurred_at: new Date('2026-08-22T12:00:00Z'),
      },
      {
        id: 'a3',
        tenant_id: 'tenant-1',
        employee_id: 'e3',
        type: AttendanceEventType.DOCTOR,
        occurred_at: new Date('2026-08-22T14:00:00Z'),
      },
    ]);
    systemPrisma.attendanceEvent.findFirst.mockImplementation(
      async (args: { where: { employee_id: string } }) =>
        args.where.employee_id === 'e2'
          ? {
              type: AttendanceEventType.PAUSE,
              occurred_at: new Date('2026-08-22T12:00:00Z'),
            }
          : {
              type: AttendanceEventType.DOCTOR,
              occurred_at: new Date('2026-08-22T14:00:00Z'),
            },
    );

    const closeTime = new Date('2026-08-23T05:00:00Z');
    await service.run(closeTime);

    expect(systemPrisma.attendanceEvent.create).toHaveBeenCalledTimes(2);
    expect(systemPrisma.attendanceEvent.create).toHaveBeenCalledWith({
      data: {
        tenant_id: 'tenant-2',
        employee_id: 'e2',
        type: AttendanceEventType.CLOCK_OUT,
        source: AttendanceEventSource.AUTO_SHIFT_CLOSE,
        occurred_at: closeTime,
      },
    });
    expect(systemPrisma.attendanceEvent.create).toHaveBeenCalledWith({
      data: {
        tenant_id: 'tenant-1',
        employee_id: 'e3',
        type: AttendanceEventType.CLOCK_OUT,
        source: AttendanceEventSource.AUTO_SHIFT_CLOSE,
        occurred_at: closeTime,
      },
    });
  });

  it('AUT-3007: closes the open labor entries of the employee together with the auto CLOCK_OUT', async () => {
    const shiftStart = new Date('2026-08-22T05:00:00Z');
    const closeTime = new Date('2026-08-22T22:30:00Z');
    systemPrisma.attendanceEvent.groupBy.mockResolvedValue([
      {
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        _max: { occurred_at: shiftStart },
      },
    ]);
    systemPrisma.attendanceEvent.findMany.mockResolvedValue([
      {
        id: 'a1',
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: shiftStart,
      },
    ]);
    systemPrisma.attendanceEvent.findFirst.mockResolvedValue({
      type: AttendanceEventType.CLOCK_IN,
      occurred_at: shiftStart,
    });

    await service.run(closeTime);

    expect(systemPrisma.laborEntry.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        ended_at: null,
        started_at: { lte: closeTime },
      },
      data: {
        ended_at: closeTime,
        pause_reason: LaborPauseReason.AUTO_SHIFT_CLOSE,
      },
    });
  });

  it('AUT-3007: keeps a night shift 22:00 open after midnight but closes a forgotten 07:00 shift', async () => {
    const closeTime = new Date('2026-08-22T22:30:00Z');
    const history: Record<
      string,
      { type: AttendanceEventType; occurred_at: Date }[]
    > = {
      night: [
        {
          type: AttendanceEventType.CLOCK_IN,
          occurred_at: new Date('2026-08-22T20:00:00Z'),
        },
      ],
      // Kommen 05:00, then pause and return in the afternoon: the latest event
      // (17:00) is only 5.5 h old, but the shift started 17.5 h ago.
      morning: [
        {
          type: AttendanceEventType.CLOCK_IN,
          occurred_at: new Date('2026-08-22T05:00:00Z'),
        },
        {
          type: AttendanceEventType.PAUSE,
          occurred_at: new Date('2026-08-22T12:00:00Z'),
        },
        {
          type: AttendanceEventType.CLOCK_IN,
          occurred_at: new Date('2026-08-22T12:30:00Z'),
        },
        {
          type: AttendanceEventType.DOCTOR,
          occurred_at: new Date('2026-08-22T15:00:00Z'),
        },
        {
          type: AttendanceEventType.CLOCK_IN,
          occurred_at: new Date('2026-08-22T17:00:00Z'),
        },
      ],
    };
    systemPrisma.attendanceEvent.groupBy.mockResolvedValue(
      Object.entries(history).map(([employee_id, rows]) => ({
        tenant_id: 'tenant-1',
        employee_id,
        _max: { occurred_at: rows[rows.length - 1].occurred_at },
      })),
    );
    systemPrisma.attendanceEvent.findMany.mockResolvedValue(
      Object.entries(history).map(([employee_id, rows]) => ({
        id: `latest-${employee_id}`,
        tenant_id: 'tenant-1',
        employee_id,
        ...rows[rows.length - 1],
      })),
    );
    systemPrisma.attendanceEvent.findFirst.mockImplementation(
      async (args: {
        where: {
          employee_id: string;
          type?: AttendanceEventType;
          occurred_at?: { gt: Date };
        };
        orderBy: { occurred_at: 'asc' | 'desc' }[];
      }) => {
        const { employee_id, type, occurred_at } = args.where;
        const rows = history[employee_id]
          .filter((r) => !type || r.type === type)
          .filter((r) => !occurred_at || r.occurred_at > occurred_at.gt);
        const sorted = [...rows].sort(
          (x, y) =>
            (args.orderBy[0].occurred_at === 'asc' ? 1 : -1) *
            (x.occurred_at.getTime() - y.occurred_at.getTime()),
        );
        return sorted[0] ?? null;
      },
    );

    await service.run(closeTime);

    expect(systemPrisma.attendanceEvent.create).toHaveBeenCalledTimes(1);
    expect(systemPrisma.attendanceEvent.create).toHaveBeenCalledWith({
      data: {
        tenant_id: 'tenant-1',
        employee_id: 'morning',
        type: AttendanceEventType.CLOCK_OUT,
        source: AttendanceEventSource.AUTO_SHIFT_CLOSE,
        occurred_at: closeTime,
      },
    });
  });

  it('skips employees whose latest event is CLOCK_OUT', async () => {
    systemPrisma.attendanceEvent.groupBy.mockResolvedValue([
      {
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        _max: { occurred_at: new Date('2026-08-22T17:00:00Z') },
      },
    ]);
    systemPrisma.attendanceEvent.findMany.mockResolvedValue([
      {
        id: 'a4',
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        type: AttendanceEventType.CLOCK_OUT,
        occurred_at: new Date('2026-08-22T17:00:00Z'),
      },
    ]);

    await service.run(new Date());

    expect(systemPrisma.attendanceEvent.create).not.toHaveBeenCalled();
  });

  it('skips employees whose latest event occurred_at is in the future relative to now', async () => {
    const closeTime = new Date('2026-08-22T23:59:00Z');
    systemPrisma.attendanceEvent.groupBy.mockResolvedValue([
      {
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        _max: { occurred_at: new Date('2026-08-23T08:00:00Z') },
      },
    ]);

    await service.run(closeTime);

    expect(systemPrisma.attendanceEvent.findMany).not.toHaveBeenCalled();
    expect(systemPrisma.attendanceEvent.create).not.toHaveBeenCalled();
  });

  it('does not create duplicate CLOCK_OUT when employee clocks out between read and write', async () => {
    const closeTime = new Date('2026-08-22T23:59:00Z');
    const employeeClockOutTime = new Date('2026-08-22T23:58:30Z');

    type EventRow = {
      id: string;
      tenant_id: string;
      employee_id: string;
      type: AttendanceEventType;
      source: AttendanceEventSource;
      occurred_at: Date;
      createdAt: Date;
    };

    const events: EventRow[] = [
      {
        id: 'evt-in-1',
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        type: AttendanceEventType.CLOCK_IN,
        source: AttendanceEventSource.SELF,
        occurred_at: new Date('2026-08-22T08:00:00Z'),
        createdAt: new Date('2026-08-22T08:00:00Z'),
      },
      {
        id: 'evt-in-2',
        tenant_id: 'tenant-1',
        employee_id: 'e2',
        type: AttendanceEventType.CLOCK_IN,
        source: AttendanceEventSource.SELF,
        occurred_at: new Date('2026-08-22T09:00:00Z'),
        createdAt: new Date('2026-08-22T09:00:00Z'),
      },
    ];

    const findLatestForEmployee = (tenantId: string, employeeId: string) =>
      events
        .filter((e) => e.tenant_id === tenantId && e.employee_id === employeeId)
        .sort(
          (a, b) =>
            b.occurred_at.getTime() - a.occurred_at.getTime() ||
            b.createdAt.getTime() - a.createdAt.getTime(),
        )[0] ?? null;

    const attendanceEventDelegate = {
      groupBy: vi.fn(async () => [
        {
          tenant_id: 'tenant-1',
          employee_id: 'e1',
          _max: { occurred_at: events[0].occurred_at },
        },
        {
          tenant_id: 'tenant-1',
          employee_id: 'e2',
          _max: { occurred_at: events[1].occurred_at },
        },
      ]),
      findMany: vi.fn(async () => {
        const snapshot = [events[0], events[1]];
        // Simulate employee e1 clocking out right after the scheduler's read.
        events.push({
          id: 'evt-self-out-1',
          tenant_id: 'tenant-1',
          employee_id: 'e1',
          type: AttendanceEventType.CLOCK_OUT,
          source: AttendanceEventSource.SELF,
          occurred_at: employeeClockOutTime,
          createdAt: employeeClockOutTime,
        });
        return snapshot;
      }),
      findFirst: vi.fn(
        async ({
          where,
        }: {
          where: { tenant_id: string; employee_id: string };
        }) => findLatestForEmployee(where.tenant_id, where.employee_id),
      ),
      create: vi.fn(
        async ({
          data,
        }: {
          data: {
            tenant_id: string;
            employee_id: string;
            type: AttendanceEventType;
            source: AttendanceEventSource;
            occurred_at: Date;
          };
        }) => {
          const created: EventRow = {
            id: `evt-${events.length + 1}`,
            ...data,
            createdAt: new Date(data.occurred_at),
          };
          events.push(created);
          return created;
        },
      ),
    };

    const racePrisma = {
      attendanceEvent: attendanceEventDelegate,
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          $executeRaw: vi.fn(),
          attendanceEvent: attendanceEventDelegate,
          laborEntry: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
        }),
      ),
      ...cronJobLockTestStub(),
    } as unknown as SystemPrismaService;

    const raceService = new HrAttendanceSchedulerService(racePrisma);
    await raceService.run(closeTime);

    const e1ClockOuts = events.filter(
      (e) => e.employee_id === 'e1' && e.type === AttendanceEventType.CLOCK_OUT,
    );
    expect(e1ClockOuts).toHaveLength(1);
    expect(e1ClockOuts[0].source).toBe(AttendanceEventSource.SELF);
    expect(e1ClockOuts[0].occurred_at).toEqual(employeeClockOutTime);

    const e2ClockOuts = events.filter(
      (e) => e.employee_id === 'e2' && e.type === AttendanceEventType.CLOCK_OUT,
    );
    expect(e2ClockOuts).toHaveLength(1);
    expect(e2ClockOuts[0].source).toBe(AttendanceEventSource.AUTO_SHIFT_CLOSE);
  });

  it('retries P2034 serialization failure, sees concurrent CLOCK_OUT on re-read, and skips', async () => {
    const closeTime = new Date('2026-08-22T23:59:00Z');
    const employeeClockOutTime = new Date('2026-08-22T23:58:30Z');
    const yesterdayMorning = new Date('2026-08-22T08:00:00Z');

    systemPrisma.attendanceEvent.groupBy.mockResolvedValue([
      {
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        _max: { occurred_at: yesterdayMorning },
      },
    ]);
    systemPrisma.attendanceEvent.findMany.mockResolvedValue([
      {
        id: 'evt-in-1',
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: yesterdayMorning,
      },
    ]);
    let txAttempt = 0;
    systemPrisma.attendanceEvent.findFirst.mockImplementation(
      async (args: { where: { type?: AttendanceEventType } }) => {
        if (args.where.type === AttendanceEventType.CLOCK_OUT) return null;
        if (args.where.type === AttendanceEventType.CLOCK_IN) {
          return { occurred_at: yesterdayMorning };
        }
        return txAttempt < 2
          ? {
              type: AttendanceEventType.CLOCK_IN,
              occurred_at: yesterdayMorning,
            }
          : {
              type: AttendanceEventType.CLOCK_OUT,
              occurred_at: employeeClockOutTime,
            };
      },
    );

    const p2034 = new Prisma.PrismaClientKnownRequestError(
      'Transaction failed due to a write conflict or a deadlock',
      { code: 'P2034', clientVersion: '7.0.0' },
    );

    let txCalls = 0;
    systemPrisma.$transaction.mockImplementation(
      async (cb: (tx: unknown) => Promise<unknown>) => {
        txCalls++;
        txAttempt = txCalls;
        const result = await cb(systemPrisma);
        if (txCalls === 1) {
          throw p2034;
        }
        return result;
      },
    );

    await service.run(closeTime);

    expect(txCalls).toBe(2);
    // Attempt 1: latest + last CLOCK_OUT + shift start; attempt 2: latest only.
    expect(systemPrisma.attendanceEvent.findFirst).toHaveBeenCalledTimes(4);
    // First attempt attempted create before P2034 aborted it; second attempt saw CLOCK_OUT and skipped.
    expect(systemPrisma.attendanceEvent.create).toHaveBeenCalledTimes(1);
  });

  it('retries P2034 serialization failure, still sees open shift on re-read, and inserts one AUTO_SHIFT_CLOSE', async () => {
    const closeTime = new Date('2026-08-22T23:59:00Z');
    const yesterdayMorning = new Date('2026-08-22T08:00:00Z');

    systemPrisma.attendanceEvent.groupBy.mockResolvedValue([
      {
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        _max: { occurred_at: yesterdayMorning },
      },
    ]);
    systemPrisma.attendanceEvent.findMany.mockResolvedValue([
      {
        id: 'evt-in-1',
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: yesterdayMorning,
      },
    ]);
    systemPrisma.attendanceEvent.findFirst.mockResolvedValue({
      type: AttendanceEventType.CLOCK_IN,
      occurred_at: yesterdayMorning,
    });

    const p2034 = new Prisma.PrismaClientKnownRequestError(
      'Transaction failed due to a write conflict or a deadlock',
      { code: 'P2034', clientVersion: '7.0.0' },
    );

    const committedCreates: unknown[] = [];
    let txCalls = 0;
    systemPrisma.$transaction.mockImplementation(
      async (cb: (tx: unknown) => Promise<unknown>) => {
        txCalls++;
        const stagedCreates: unknown[] = [];
        const tx = {
          $executeRaw: systemPrisma.$executeRaw,
          laborEntry: systemPrisma.laborEntry,
          attendanceEvent: {
            findFirst: systemPrisma.attendanceEvent.findFirst,
            create: vi.fn(async (args: { data: unknown }) => {
              stagedCreates.push(args.data);
              return { id: `evt-${txCalls}` };
            }),
          },
        };
        const res = await cb(tx);
        if (txCalls === 1) {
          throw p2034;
        }
        committedCreates.push(...stagedCreates);
        return res;
      },
    );

    await service.run(closeTime);

    expect(txCalls).toBe(2);
    expect(systemPrisma.attendanceEvent.findFirst).toHaveBeenCalledTimes(6);
    expect(committedCreates).toHaveLength(1);
    expect(committedCreates[0]).toEqual({
      tenant_id: 'tenant-1',
      employee_id: 'e1',
      type: AttendanceEventType.CLOCK_OUT,
      source: AttendanceEventSource.AUTO_SHIFT_CLOSE,
      occurred_at: closeTime,
    });
  });

  it('logs and continues with the next employee when P2034 retries are exhausted', async () => {
    const closeTime = new Date('2026-08-22T23:59:00Z');
    const yesterdayMorning = new Date('2026-08-22T08:00:00Z');

    systemPrisma.attendanceEvent.groupBy.mockResolvedValue([
      {
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        _max: { occurred_at: yesterdayMorning },
      },
      {
        tenant_id: 'tenant-1',
        employee_id: 'e2',
        _max: { occurred_at: yesterdayMorning },
      },
    ]);
    systemPrisma.attendanceEvent.findMany.mockResolvedValue([
      {
        id: 'evt-in-1',
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: yesterdayMorning,
      },
      {
        id: 'evt-in-2',
        tenant_id: 'tenant-1',
        employee_id: 'e2',
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: yesterdayMorning,
      },
    ]);
    systemPrisma.attendanceEvent.findFirst.mockResolvedValue({
      type: AttendanceEventType.CLOCK_IN,
      occurred_at: yesterdayMorning,
    });

    const p2034 = new Prisma.PrismaClientKnownRequestError(
      'Transaction failed due to a write conflict or a deadlock',
      { code: 'P2034', clientVersion: '7.0.0' },
    );

    let e1Attempts = 0;
    systemPrisma.$transaction.mockImplementation(
      async (cb: (tx: unknown) => Promise<unknown>) => {
        // Distinguish e1 vs e2 by checking the create/findFirst argument via a proxy tx
        let currentEmployeeId: string | undefined;
        const tx = {
          $executeRaw: systemPrisma.$executeRaw,
          laborEntry: systemPrisma.laborEntry,
          attendanceEvent: {
            findFirst: vi.fn(
              async (args: { where: { employee_id: string } }) => {
                currentEmployeeId = args.where.employee_id;
                return systemPrisma.attendanceEvent.findFirst(args);
              },
            ),
            create: vi.fn(async (args: unknown) =>
              systemPrisma.attendanceEvent.create(args),
            ),
          },
        };
        const res = await cb(tx);
        if (currentEmployeeId === 'e1') {
          e1Attempts++;
          throw p2034;
        }
        return res;
      },
    );

    const logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    await expect(service.run(closeTime)).resolves.toBe(true);

    expect(e1Attempts).toBe(3);
    expect(logError).toHaveBeenCalledWith(
      'HR shift-close job: 1 shift(s) stayed open: e1 (tenant tenant-1).',
    );
    logError.mockRestore();
    expect(systemPrisma.attendanceEvent.create).toHaveBeenCalledWith({
      data: {
        tenant_id: 'tenant-1',
        employee_id: 'e2',
        type: AttendanceEventType.CLOCK_OUT,
        source: AttendanceEventSource.AUTO_SHIFT_CLOSE,
        occurred_at: closeTime,
      },
    });
  });

  it('AUT-3003: a failing employee is logged as error and does not stop the others', async () => {
    const closeTime = new Date();
    const openedAt = new Date(closeTime.getTime() - 15 * 3_600_000);
    const rows = ['e1', 'e2'].map((employee_id) => ({
      id: `in-${employee_id}`,
      tenant_id: 'tenant-1',
      employee_id,
      type: AttendanceEventType.CLOCK_IN,
      occurred_at: openedAt,
    }));
    systemPrisma.attendanceEvent.groupBy.mockResolvedValue(
      rows.map((r) => ({ ...r, _max: { occurred_at: openedAt } })),
    );
    systemPrisma.attendanceEvent.findMany.mockResolvedValue(rows);
    systemPrisma.attendanceEvent.findFirst.mockResolvedValue(rows[0]);
    systemPrisma.$transaction.mockRejectedValueOnce(new Error('broken row'));
    const logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    await expect(service.run(closeTime)).rejects.toThrow('broken row');

    expect(systemPrisma.attendanceEvent.create).toHaveBeenCalledTimes(1);
    expect(logError).toHaveBeenCalledWith(
      'HR shift-close job: 1 shift(s) stayed open: e1 (tenant tenant-1).',
    );
    logError.mockRestore();
  });

  it('does not swallow or retry non-retryable transaction errors', async () => {
    const closeTime = new Date('2026-08-22T23:59:00Z');
    const yesterdayMorning = new Date('2026-08-22T08:00:00Z');

    systemPrisma.attendanceEvent.groupBy.mockResolvedValue([
      {
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        _max: { occurred_at: yesterdayMorning },
      },
    ]);
    systemPrisma.attendanceEvent.findMany.mockResolvedValue([
      {
        id: 'evt-in-1',
        tenant_id: 'tenant-1',
        employee_id: 'e1',
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: yesterdayMorning,
      },
    ]);

    systemPrisma.$transaction.mockRejectedValue(
      new Error('Unexpected database error'),
    );

    await expect(service.run(closeTime)).rejects.toThrow(
      'Unexpected database error',
    );
    expect(systemPrisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('is idempotent: a retried run closes the open shift only once', async () => {
    const clockIn = {
      id: 'a1',
      tenant_id: 'tenant-1',
      employee_id: 'e1',
      type: AttendanceEventType.CLOCK_IN as AttendanceEventType,
      occurred_at: new Date('2026-08-22T08:00:00Z'),
    };
    const events = [clockIn];
    const latest = () => events[events.length - 1];
    systemPrisma.attendanceEvent.groupBy.mockImplementation(() =>
      Promise.resolve([
        {
          tenant_id: 'tenant-1',
          employee_id: 'e1',
          _max: { occurred_at: latest().occurred_at },
        },
      ]),
    );
    systemPrisma.attendanceEvent.findMany.mockImplementation(() =>
      Promise.resolve([latest()]),
    );
    systemPrisma.attendanceEvent.findFirst.mockImplementation(() =>
      Promise.resolve(latest()),
    );
    systemPrisma.attendanceEvent.create.mockImplementation(
      (args: { data: Omit<typeof clockIn, 'id'> }) => {
        events.push({ id: `a${events.length + 1}`, ...args.data });
        return Promise.resolve({});
      },
    );

    const closeTime = new Date('2026-08-22T23:59:00Z');
    await service.run(closeTime);
    await service.run(closeTime);

    expect(systemPrisma.attendanceEvent.create).toHaveBeenCalledTimes(1);
    expect(events.map((event) => event.type)).toEqual([
      AttendanceEventType.CLOCK_IN,
      AttendanceEventType.CLOCK_OUT,
    ]);
  });
});
