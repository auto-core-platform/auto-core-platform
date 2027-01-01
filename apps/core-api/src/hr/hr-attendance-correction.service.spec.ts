import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import {
  AttendanceEventSource,
  AttendanceEventType as T,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { HrAttendanceCorrectionService } from './hr-attendance-correction.service.js';
import { HrIdentityService } from './hr-identity.service.js';
import { HrSiteScopeService } from './hr-site-scope.service.js';
import { allSitesScope } from './hr-site-scope.spec.support.js';

const original = {
  id: 'evt-auto',
  tenant_id: 'tenant-1',
  employee_id: 'emp-1',
  type: T.CLOCK_OUT as (typeof T)[keyof typeof T],
  source: AttendanceEventSource.AUTO_SHIFT_CLOSE as AttendanceEventSource,
  occurred_at: new Date('2026-08-21T21:59:00Z'),
  note: null,
  createdAt: new Date('2026-08-21T21:59:00Z'),
  corrects_event_id: null,
  voids_original: false,
  corrections: [] as { id: string; voids_original: boolean }[],
};
const clockIn = {
  id: 'evt-in',
  type: T.CLOCK_IN,
  occurred_at: new Date('2026-08-21T05:30:00Z'),
  createdAt: new Date('2026-08-21T05:30:00Z'),
};
const autoOut = {
  id: 'evt-auto',
  type: T.CLOCK_OUT,
  occurred_at: original.occurred_at,
  createdAt: original.createdAt,
};

describe('HrAttendanceCorrectionService', () => {
  let service: HrAttendanceCorrectionService;
  let identity: { assertOwnerAdmin: jest.Mock };
  let prisma: {
    $transaction: jest.Mock;
    $executeRaw: jest.Mock;
    attendanceEvent: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      findFirstOrThrow: jest.Mock;
    };
    site: { findFirst: jest.Mock };
    employeeWorkSchedule: { findFirst: jest.Mock };
    laborEntry: { findMany: jest.Mock; updateMany: jest.Mock };
    workshopTask: { updateMany: jest.Mock };
  };
  let realtime: { emitEntityUpdated: jest.Mock };
  let audit: { recordTenantMutation: jest.Mock };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn(async (cb: (tx: unknown) => unknown) => cb(prisma)),
      $executeRaw: jest.fn().mockResolvedValue(1),
      attendanceEvent: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([clockIn, autoOut]),
        create: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ id: 'evt-new', ...data }),
          ),
        update: jest.fn().mockResolvedValue({}),
        findFirstOrThrow: jest
          .fn()
          .mockResolvedValue({ ...original, corrections: [] }),
      },
      site: {
        findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
      },
      employeeWorkSchedule: { findFirst: jest.fn().mockResolvedValue(null) },
      laborEntry: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      workshopTask: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    realtime = { emitEntityUpdated: jest.fn() };
    audit = { recordTenantMutation: jest.fn().mockResolvedValue(undefined) };
    identity = { assertOwnerAdmin: jest.fn() };
    const module = await Test.createTestingModule({
      providers: [
        HrAttendanceCorrectionService,
        { provide: HrSiteScopeService, useValue: allSitesScope() },
        { provide: PrismaService, useValue: prisma },
        { provide: HrIdentityService, useValue: identity },
        { provide: AuditService, useValue: audit },
        { provide: DashboardRealtimeService, useValue: realtime },
        {
          provide: TenantContextService,
          useValue: {
            getTenantId: jest.fn().mockResolvedValue('tenant-1'),
            getAuthenticatedUser: jest
              .fn()
              .mockReturnValue({ userId: 'user-owner' }),
          },
        },
      ],
    }).compile();
    service = module.get(HrAttendanceCorrectionService);
  });

  /** Freezes only `Date`, so a fixture day counts as "today" (AUT-2689) while promises and timers stay real. */
  function setToday(iso: string) {
    jest.useFakeTimers({
      now: new Date(iso),
      doNotFake: [
        'nextTick',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
        'queueMicrotask',
        'performance',
      ],
    });
  }

  afterEach(() => {
    jest.useRealTimers();
  });

  function stubOriginal(extra: Partial<typeof original> = {}) {
    // 1st findFirst: original; 2nd: anchor; 3rd: last effective event after the change
    prisma.attendanceEvent.findFirst
      .mockResolvedValueOnce({ ...original, ...extra })
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ type: T.CLOCK_OUT });
  }

  it('cancel keeps the original and appends a marker row with the reason', async () => {
    stubOriginal();
    // cancelling today's Gehen leaves a running shift, which is allowed (AUT-2689)
    const now = Date.now();
    prisma.attendanceEvent.findMany.mockResolvedValue([
      {
        ...clockIn,
        occurred_at: new Date(now - 120_000),
        createdAt: new Date(now - 120_000),
      },
      {
        ...autoOut,
        occurred_at: new Date(now - 60_000),
        createdAt: new Date(now - 60_000),
      },
    ]);
    const result = await service.cancel('evt-auto', { reason: ' Falsch ' });

    expect(identity.assertOwnerAdmin).toHaveBeenCalled();
    expect(prisma.attendanceEvent.create).toHaveBeenCalledTimes(1);
    expect(prisma.attendanceEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        source: AttendanceEventSource.CORRECTION,
        corrects_event_id: 'evt-auto',
        voids_original: true,
        note: 'Falsch',
      }),
    });
    expect(result.event.id).toBe('evt-auto');
  });

  describe('past day must end with Gehen (AUT-2689)', () => {
    it('rejects correcting a past Gehen to Pause with ATTENDANCE_DAY_NOT_CLOSED', async () => {
      stubOriginal();

      await expect(
        service.correct('evt-auto', { type: T.PAUSE, reason: 'Pause' }),
      ).rejects.toMatchObject({
        status: 409,
        response: {
          code: 'ATTENDANCE_DAY_NOT_CLOSED',
          message: expect.stringContaining('Gehen'),
        },
      });
      expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
    });

    it('rejects cancelling a past Gehen that leaves the day open', async () => {
      stubOriginal();

      await expect(
        service.cancel('evt-auto', { reason: 'Falsch' }),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'ATTENDANCE_DAY_NOT_CLOSED' },
      });
      expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
    });

    it.each([T.PAUSE, T.DOCTOR])(
      'rejects correcting a past Gehen to %s although a later day has a Kommen',
      async (type) => {
        const nextIn = {
          id: 'evt-next-in',
          type: T.CLOCK_IN,
          occurred_at: new Date('2026-08-22T05:00:00Z'),
          createdAt: new Date('2026-08-22T05:00:00Z'),
        };
        prisma.attendanceEvent.findMany.mockResolvedValue([
          clockIn,
          autoOut,
          nextIn,
        ]);
        stubOriginal();

        await expect(
          service.correct('evt-auto', { type, reason: 'Pause' }),
        ).rejects.toMatchObject({
          status: 409,
          response: { code: 'ATTENDANCE_DAY_NOT_CLOSED' },
        });
        expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
      },
    );

    it('allows correcting the Kommen of a closed night shift with a Pause before midnight', async () => {
      const night = (
        [
          ['in-1', T.CLOCK_IN, '2026-12-07T20:30:00Z'],
          ['pause', T.PAUSE, '2026-12-07T22:45:00Z'],
          ['in-2', T.CLOCK_IN, '2026-12-07T23:15:00Z'],
          ['out', T.CLOCK_OUT, '2026-12-08T05:00:00Z'],
        ] as const
      ).map(([id, type, at]) => ({
        id,
        type,
        occurred_at: new Date(at),
        createdAt: new Date(at),
      }));
      prisma.attendanceEvent.findMany.mockResolvedValue(night);
      stubOriginal({
        id: 'in-1',
        type: T.CLOCK_IN,
        occurred_at: night[0].occurred_at,
      });

      await service.correct('in-1', {
        occurredAt: '2026-12-07T20:00:00Z',
        reason: 'Früher gekommen',
      });

      expect(prisma.attendanceEvent.create).toHaveBeenCalledTimes(2);
    });

    it.each(['correct', 'cancel'] as const)(
      "rejects %s of yesterday's Gehen at 06:30 today although the shift started less than 24 h ago",
      async (action) => {
        setToday('2026-12-08T05:30:00Z'); // 06:30 Vienna
        const yesterday = [
          ['in-1', T.CLOCK_IN, '2026-12-07T06:00:00Z'],
          ['out', T.CLOCK_OUT, '2026-12-07T14:00:00Z'],
        ] as const;
        const rows = yesterday.map(([id, type, at]) => ({
          id,
          type,
          occurred_at: new Date(at),
          createdAt: new Date(at),
        }));
        prisma.attendanceEvent.findMany.mockResolvedValue(rows);
        stubOriginal({ id: 'out', occurred_at: rows[1].occurred_at });

        const result =
          action === 'correct'
            ? service.correct('out', { type: T.PAUSE, reason: 'Pause' })
            : service.cancel('out', { reason: 'Falsch' });

        await expect(result).rejects.toMatchObject({
          status: 409,
          response: { code: 'ATTENDANCE_DAY_NOT_CLOSED' },
        });
        expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
      },
    );

    it.each<[string, string | null]>([
      ['closed 13 h night shift', '2026-12-08T08:00:00Z'],
      ['running night shift', null],
    ])(
      'allows correcting the first-day Kommen of a %s',
      async (_name, outAt) => {
        setToday(outAt ? '2026-12-08T09:00:00Z' : '2026-12-08T02:00:00Z');
        const rows = [
          ['in-1', T.CLOCK_IN, '2026-12-07T19:00:00Z'],
          ['pause', T.PAUSE, '2026-12-07T23:30:00Z'],
          ['in-2', T.CLOCK_IN, '2026-12-08T00:00:00Z'],
          ...(outAt ? [['out', T.CLOCK_OUT, outAt]] : []),
        ] as const;
        const night = rows.map(([id, type, at]) => ({
          id,
          type,
          occurred_at: new Date(at),
          createdAt: new Date(at),
        }));
        prisma.attendanceEvent.findMany.mockResolvedValue(night);
        stubOriginal({
          id: 'in-1',
          type: T.CLOCK_IN,
          occurred_at: night[0].occurred_at,
        });

        await service.correct('in-1', {
          occurredAt: '2026-12-07T19:15:00Z',
          reason: 'Später gekommen',
        });

        expect(prisma.attendanceEvent.create).toHaveBeenCalledTimes(2);
      },
    );

    it('allows a correction that keeps the past day closed with Gehen', async () => {
      stubOriginal();

      await service.correct('evt-auto', {
        occurredAt: '2026-08-21T14:30:00Z',
        reason: 'Gegangen um 16:30',
      });

      expect(prisma.attendanceEvent.create).toHaveBeenCalledTimes(2);
    });

    it('allows an open Pause today: a running shift is never rejected', async () => {
      // Midday: just after Vienna midnight the entries below would belong to yesterday.
      setToday('2026-08-21T10:00:00Z');
      const now = Date.now();
      const rows = [
        { id: 'in', type: T.CLOCK_IN, occurred_at: new Date(now - 600_000) },
        { id: 'out', type: T.CLOCK_OUT, occurred_at: new Date(now - 300_000) },
      ].map((e) => ({ ...e, createdAt: e.occurred_at }));
      prisma.attendanceEvent.findMany.mockResolvedValue(rows);
      stubOriginal({
        id: 'out',
        occurred_at: rows[1].occurred_at,
        createdAt: rows[1].occurred_at,
      });

      await service.correct('out', { type: T.PAUSE, reason: 'Pause' });

      expect(prisma.attendanceEvent.create).toHaveBeenCalledTimes(2);
    });
  });

  it('correct moves an auto-closed CLOCK_OUT as marker plus replacement row', async () => {
    stubOriginal();

    const result = await service.correct('evt-auto', {
      occurredAt: '2026-08-21T14:30:00Z',
      reason: 'Gegangen um 16:30',
    });

    expect(prisma.attendanceEvent.create).toHaveBeenCalledTimes(2);
    expect(prisma.attendanceEvent.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        type: T.CLOCK_OUT,
        occurred_at: new Date('2026-08-21T14:30:00Z'),
        source: AttendanceEventSource.CORRECTION,
        corrects_event_id: 'evt-auto',
        voids_original: false,
        note: 'Gegangen um 16:30',
      }),
    });
    expect(result.state).toBe('CLOCKED_OUT');
  });

  it('shortens the automatically ended task time to the corrected leave time with an audit entry (AUT-3001)', async () => {
    stubOriginal();
    const startedAt = new Date('2026-08-21T06:00:00Z');
    prisma.laborEntry.findMany.mockImplementation(
      ({ where }: { where: { pause_reason?: string } }) =>
        Promise.resolve(
          where.pause_reason === 'AUTO_SHIFT_CLOSE'
            ? [
                {
                  id: 'labor-1',
                  started_at: startedAt,
                  ended_at: new Date('2026-08-21T21:59:02Z'),
                },
              ]
            : [],
        ),
    );

    await service.correct('evt-auto', {
      occurredAt: '2026-08-21T14:00:00Z',
      reason: 'Gegangen um 16:00',
    });

    expect(prisma.laborEntry.findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        tenant_id: 'tenant-1',
        employee_id: 'emp-1',
        pause_reason: 'AUTO_SHIFT_CLOSE',
        started_at: { lt: new Date('2026-08-21T14:00:00Z') },
      }),
      select: expect.any(Object),
    });
    expect(prisma.laborEntry.updateMany).toHaveBeenCalledWith({
      where: { id: 'labor-1', tenant_id: 'tenant-1' },
      data: { ended_at: new Date('2026-08-21T14:00:00Z') },
    });
    expect(audit.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'LaborEntryCorrection',
        entityId: 'labor-1',
        before: expect.objectContaining({
          ended_at: '2026-08-21T21:59:02.000Z',
        }),
        after: expect.objectContaining({
          ended_at: '2026-08-21T14:00:00.000Z',
          correction_reason: 'Gegangen um 16:00',
        }),
      }),
      prisma,
    );
  });

  it('leaves task time alone when the leave was not set by the automatic close (AUT-3001)', async () => {
    stubOriginal({ source: AttendanceEventSource.SELF });

    await service.correct('evt-auto', {
      occurredAt: '2026-08-21T14:00:00Z',
      reason: 'Gegangen um 16:00',
    });

    expect(prisma.laborEntry.findMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ pause_reason: 'AUTO_SHIFT_CLOSE' }),
      }),
    );
    expect(prisma.laborEntry.updateMany).not.toHaveBeenCalled();
  });

  it('rejects a correction that breaks the sequence with ATTENDANCE_SEQUENCE_INVALID', async () => {
    stubOriginal();

    await expect(
      service.correct('evt-auto', {
        occurredAt: '2026-08-21T04:00:00Z',
        reason: 'vor dem Kommen',
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'ATTENDANCE_SEQUENCE_INVALID' },
    });
    expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
  });

  it('rejects a correction that makes the shift longer than 24 h with ATTENDANCE_SHIFT_TOO_LONG (AUT-2589)', async () => {
    stubOriginal();

    await expect(
      service.correct('evt-auto', {
        occurredAt: '2026-08-22T06:00:00Z', // 24.5 h after Kommen
        reason: 'Gehen vergessen',
      }),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'ATTENDANCE_SHIFT_TOO_LONG', field: 'occurredAt' },
    });
    expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
  });

  it.each([
    ['2026-08-21T19:00:00Z', true], // 13.5 h: flagged, still saved
    ['2026-08-21T15:00:00Z', false], // 9.5 h
  ])(
    'a correction to %s answers needsReview %s and still saves with an audit entry (AUT-2589)',
    async (occurredAt, flagged) => {
      stubOriginal();
      prisma.attendanceEvent.findFirstOrThrow.mockResolvedValue({
        ...original,
        id: 'evt-new',
        source: AttendanceEventSource.CORRECTION,
        corrections: [],
      });

      const result = await service.correct('evt-auto', {
        occurredAt,
        reason: 'Gegangen später',
      });

      expect(result.event.needsReview).toBe(flagged);
      expect(prisma.attendanceEvent.create).toHaveBeenCalledTimes(2);
      expect(audit.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          before: expect.objectContaining({
            occurred_at: original.occurred_at.toISOString(),
          }),
          after: expect.objectContaining({
            occurred_at: new Date(occurredAt).toISOString(),
            reason: 'Gegangen später',
          }),
        }),
        expect.anything(),
      );
    },
  );

  it('rejects a correction in the future with HR_ATTENDANCE_OCCURRED_AT_IN_FUTURE', async () => {
    stubOriginal();

    await expect(
      service.correct('evt-auto', {
        occurredAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        reason: 'Tippfehler',
      }),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'HR_ATTENDANCE_OCCURRED_AT_IN_FUTURE' },
    });
    expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
  });

  it('rejects a missing reason with ATTENDANCE_NOTE_REQUIRED', async () => {
    await expect(
      service.cancel('evt-auto', { reason: '  ' }),
    ).rejects.toMatchObject({
      response: { code: 'ATTENDANCE_NOTE_REQUIRED' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('returns ATTENDANCE_EVENT_NOT_FOUND for an unknown or foreign event', async () => {
    prisma.attendanceEvent.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.cancel('evt-x', { reason: 'Falsch' }),
    ).rejects.toMatchObject({
      status: 404,
      response: { code: 'ATTENDANCE_EVENT_NOT_FOUND' },
    });
    expect(prisma.attendanceEvent.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 'tenant-1' }),
      }),
    );
  });

  it('cancels a cancelled event again idempotently: same answer, nothing written (AUT-2690)', async () => {
    stubOriginal({ corrections: [{ id: 'evt-marker', voids_original: true }] });

    const result = await service.cancel('evt-auto', { reason: 'nochmal' });

    expect(result.event.id).toBe('evt-auto');
    expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
  });

  it('still rejects a correction of a cancelled event with ATTENDANCE_EVENT_ALREADY_CANCELLED', async () => {
    stubOriginal({ corrections: [{ id: 'evt-marker', voids_original: true }] });

    await expect(
      service.correct('evt-auto', { reason: 'nochmal' }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'ATTENDANCE_EVENT_ALREADY_CANCELLED' },
    });
  });

  it('returns ATTENDANCE_EVENT_ALREADY_CORRECTED with the replacement id for a corrected event (AUT-2399)', async () => {
    stubOriginal({
      corrections: [
        { id: 'evt-marker', voids_original: true },
        { id: 'evt-replacement', voids_original: false },
      ],
    });

    await expect(
      service.correct('evt-auto', { reason: 'nochmal' }),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        code: 'ATTENDANCE_EVENT_ALREADY_CORRECTED',
        replacementEventId: 'evt-replacement',
      },
    });
  });

  it('writes an audit entry with old value, new value and reason for a cancel and a correction (AUT-2399)', async () => {
    setToday('2026-08-21T21:59:30Z');
    stubOriginal();
    await service.cancel('evt-auto', { reason: 'Falsch' });
    expect(audit.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'AttendanceEvent',
        entityId: 'evt-auto',
        before: expect.objectContaining({ type: T.CLOCK_OUT }),
        after: { voided: true, reason: 'Falsch' },
      }),
      prisma,
    );

    audit.recordTenantMutation.mockClear();
    stubOriginal();
    await service.correct('evt-auto', {
      occurredAt: '2026-08-21T14:30:00Z',
      reason: 'Gegangen um 16:30',
    });
    expect(audit.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        before: expect.objectContaining({
          occurred_at: '2026-08-21T21:59:00.000Z',
        }),
        after: expect.objectContaining({
          occurred_at: '2026-08-21T14:30:00.000Z',
          reason: 'Gegangen um 16:30',
        }),
      }),
      prisma,
    );
  });

  describe('Pause plus Kommen (AUT-2399)', () => {
    const at = (hhmm: string) => new Date(`2026-12-08T${hhmm}:00Z`);
    const day = [
      { id: 'in-1', type: T.CLOCK_IN, occurred_at: at('06:50') },
      { id: 'pause', type: T.PAUSE, occurred_at: at('11:00') },
      { id: 'in-2', type: T.CLOCK_IN, occurred_at: at('11:30') },
    ].map((e) => ({ ...e, createdAt: e.occurred_at }));

    function stubDay() {
      prisma.attendanceEvent.findMany.mockResolvedValue(day);
      prisma.attendanceEvent.findFirst.mockImplementation(
        ({ where }: { where: { id?: string; type?: string } }) => {
          const hit = day.find((e) => e.id === where.id);
          if (hit) {
            return Promise.resolve({
              ...original,
              ...hit,
              tenant_id: 'tenant-1',
              corrections: [],
            });
          }
          return Promise.resolve(where.type ? null : { type: T.CLOCK_IN });
        },
      );
    }

    it('names the entry that blocks the cancel, with type and local time', async () => {
      stubDay();

      await expect(
        service.cancel('pause', { reason: 'Falscher Tag' }),
      ).rejects.toMatchObject({
        status: 409,
        response: {
          code: 'ATTENDANCE_CANCEL_BREAKS_SEQUENCE',
          conflictingEventId: 'in-2',
          conflictingType: T.CLOCK_IN,
          conflictingAt: '08.12. 12:30',
        },
      });
      expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
    });

    it('cancels the Pause and the following Kommen in one transaction with one reason', async () => {
      setToday('2026-12-08T13:00:00Z');
      stubDay();

      await service.cancel('pause', {
        reason: 'Falscher Tag',
        withPartner: true,
      });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      const marked = prisma.attendanceEvent.create.mock.calls.map(
        ([arg]: [{ data: Record<string, unknown> }]) => [
          arg.data.corrects_event_id,
          arg.data.voids_original,
          arg.data.note,
        ],
      );
      expect(marked).toEqual([
        ['pause', true, 'Falscher Tag'],
        ['in-2', true, 'Falscher Tag'],
      ]);
      expect(audit.recordTenantMutation).toHaveBeenCalledTimes(2);
    });
  });

  describe('pair cancel partner check (AUT-2399)', () => {
    const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00Z`);
    function stubWindow(rows: { id: string; type: T; occurred_at: Date }[]) {
      const day = rows.map((e) => ({ ...e, createdAt: e.occurred_at }));
      prisma.attendanceEvent.findMany.mockResolvedValue(day);
      prisma.attendanceEvent.findFirst.mockImplementation(
        ({ where }: { where: { id?: string; type?: string } }) => {
          const hit = day.find((e) => e.id === where.id);
          if (hit) {
            return Promise.resolve({
              ...original,
              ...hit,
              tenant_id: 'tenant-1',
              corrections: [],
            });
          }
          return Promise.resolve(where.type ? null : { type: T.CLOCK_OUT });
        },
      );
    }

    it('refuses with 409 when the server pairs a different entry than the dialog showed (night shift across midnight)', async () => {
      stubWindow([
        {
          id: 'in-1',
          type: T.CLOCK_IN,
          occurred_at: at('2026-12-07', '22:00'),
        },
        { id: 'pause', type: T.PAUSE, occurred_at: at('2026-12-07', '23:45') },
        {
          id: 'in-2',
          type: T.CLOCK_IN,
          occurred_at: at('2026-12-08', '00:15'),
        },
        {
          id: 'out',
          type: T.CLOCK_OUT,
          occurred_at: at('2026-12-08', '06:00'),
        },
      ]);

      await expect(
        service.cancel('in-2', {
          reason: 'Falsch',
          withPartner: true,
          partnerEventId: 'out',
        }),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'ATTENDANCE_PARTNER_MISMATCH' },
      });
      expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
    });

    it('cancels exactly the pair and leaves three following shifts untouched', async () => {
      const shifts = ['08', '09', '10', '11'].flatMap((d) => [
        {
          id: `in-${d}`,
          type: T.CLOCK_IN,
          occurred_at: at(`2026-12-${d}`, '07:00'),
        },
        {
          id: `out-${d}`,
          type: T.CLOCK_OUT,
          occurred_at: at(`2026-12-${d}`, '15:00'),
        },
      ]);
      stubWindow(shifts);

      await service.cancel('out-08', {
        reason: 'Schicht falsch',
        withPartner: true,
        partnerEventId: 'in-08',
      });

      expect(
        prisma.attendanceEvent.create.mock.calls.map(
          ([arg]: [{ data: { corrects_event_id: string } }]) =>
            arg.data.corrects_event_id,
        ),
      ).toEqual(['out-08', 'in-08']);
    });
  });

  describe('open order time after cancel or correct (AUT-3000)', () => {
    const inAt = new Date('2026-12-08T05:00:00Z');
    const inRow = {
      id: 'in',
      type: T.CLOCK_IN,
      occurred_at: inAt,
      createdAt: inAt,
    };
    const openEntry = (startedAt: string) => ({
      id: 'labor-1',
      started_at: new Date(startedAt),
      workshop_task_id: 'task-1',
      workshop_task: {
        title: 'Bremsen',
        workshop_order: { site_id: 'site-1' },
      },
    });

    beforeEach(() => {
      setToday('2026-12-08T09:00:00Z');
      prisma.attendanceEvent.findMany.mockResolvedValue([inRow]);
      stubOriginal({
        id: 'in',
        type: T.CLOCK_IN,
        occurred_at: inAt,
        createdAt: inAt,
      });
    });

    it('cancelling the only Kommen ends the running entry at that time and pauses the task', async () => {
      prisma.laborEntry.findMany.mockResolvedValue([
        openEntry('2026-12-08T05:10:00Z'),
      ]);

      const result = await service.cancel('in', { reason: 'Falsch' });

      expect(prisma.laborEntry.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            employee_id: 'emp-1',
            ended_at: null,
          }),
        }),
      );
      // started 05:10 after the cancelled 05:00 Kommen: the end is never before the start
      expect(prisma.laborEntry.updateMany).toHaveBeenCalledWith({
        where: { id: 'labor-1', tenant_id: 'tenant-1', ended_at: null },
        data: {
          ended_at: new Date('2026-12-08T05:10:00Z'),
          pause_reason: 'ATTENDANCE_PUNCH',
        },
      });
      expect(prisma.workshopTask.updateMany).toHaveBeenCalledWith({
        where: { id: 'task-1', tenant_id: 'tenant-1', status: 'IN_PROGRESS' },
        data: { status: 'PAUSED' },
      });
      expect(result.pausedTasks).toEqual([{ id: 'task-1', title: 'Bremsen' }]);
      expect(realtime.emitEntityUpdated).toHaveBeenCalledWith(
        'tenant-1',
        expect.objectContaining({ entityId: 'task-1', siteId: 'site-1' }),
      );
    });

    describe('correcting a past day', () => {
      const row = (
        id: string,
        type: (typeof T)[keyof typeof T],
        at: string,
      ) => ({
        id,
        type,
        occurred_at: new Date(at),
        createdAt: new Date(at),
      });
      const yesterdayIn = row('y-in', T.CLOCK_IN, '2026-12-07T06:00:00Z');
      const yesterdayOut = row('y-out', T.CLOCK_OUT, '2026-12-07T14:00:00Z');
      const todayIn = row('t-in', T.CLOCK_IN, '2026-12-08T05:00:00Z');

      it.each([
        {
          name: 'clocked in today: running entry stays untouched',
          rows: [yesterdayIn, yesterdayOut, todayIn],
          startedAt: '2026-12-08T05:10:00Z',
          endedAt: null,
        },
        {
          name: 'clocked out: old open entry ends at the corrected Gehen',
          rows: [yesterdayIn, yesterdayOut],
          startedAt: '2026-12-07T07:00:00Z',
          endedAt: '2026-12-07T15:00:00Z',
        },
        {
          name: 'clocked out: entry started after the corrected Gehen ends at its own start',
          rows: [yesterdayIn, yesterdayOut],
          startedAt: '2026-12-07T16:00:00Z',
          endedAt: '2026-12-07T16:00:00Z',
        },
      ])('$name', async ({ rows, startedAt, endedAt }) => {
        prisma.attendanceEvent.findMany.mockResolvedValue(rows);
        prisma.attendanceEvent.findFirst.mockReset();
        stubOriginal({
          id: 'y-out',
          type: T.CLOCK_OUT,
          occurred_at: yesterdayOut.occurred_at,
          createdAt: yesterdayOut.createdAt,
        });
        prisma.laborEntry.findMany.mockResolvedValue([openEntry(startedAt)]);

        await service.correct('y-out', {
          occurredAt: '2026-12-07T15:00:00Z',
          reason: 'Später gegangen',
        });

        if (endedAt === null) {
          expect(prisma.laborEntry.updateMany).not.toHaveBeenCalled();
          expect(prisma.workshopTask.updateMany).not.toHaveBeenCalled();
        } else {
          expect(prisma.laborEntry.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({
              data: expect.objectContaining({ ended_at: new Date(endedAt) }),
            }),
          );
        }
      });
    });

    describe('second Kommen after a Pause', () => {
      const row = (
        id: string,
        type: (typeof T)[keyof typeof T],
        at: string,
      ) => ({
        id,
        type,
        occurred_at: new Date(at),
        createdAt: new Date(at),
      });
      const pause = row('pause', T.PAUSE, '2026-12-08T07:00:00Z');
      const secondIn = row('in-2', T.CLOCK_IN, '2026-12-08T07:30:00Z');

      beforeEach(() => {
        prisma.attendanceEvent.findMany.mockResolvedValue([
          inRow,
          pause,
          secondIn,
        ]);
        prisma.attendanceEvent.findFirst.mockReset();
        stubOriginal({
          id: 'in-2',
          type: T.CLOCK_IN,
          occurred_at: secondIn.occurred_at,
          createdAt: secondIn.createdAt,
        });
      });

      it('correcting Kommen to Gehen ends the entry at the corrected time', async () => {
        prisma.laborEntry.findMany.mockResolvedValue([
          openEntry('2026-12-08T05:10:00Z'),
        ]);

        const result = await service.correct('in-2', {
          type: T.CLOCK_OUT,
          occurredAt: '2026-12-08T08:00:00Z',
          reason: 'Falsch gestempelt',
        });

        expect(prisma.laborEntry.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              ended_at: new Date('2026-12-08T08:00:00Z'),
            }),
          }),
        );
        expect(result.pausedTasks).toEqual([
          { id: 'task-1', title: 'Bremsen' },
        ]);
      });

      it('a corrected Gehen before the start closes the entry at its own start', async () => {
        prisma.laborEntry.findMany.mockResolvedValue([
          openEntry('2026-12-08T07:45:00Z'),
        ]);

        await service.correct('in-2', {
          type: T.CLOCK_OUT,
          occurredAt: '2026-12-08T07:35:00Z',
          reason: 'Früher gegangen',
        });

        expect(prisma.laborEntry.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              ended_at: new Date('2026-12-08T07:45:00Z'),
            }),
          }),
        );
      });

      it('cancelling the second Kommen leaves the Pause as state and ends the entry at the Pause', async () => {
        prisma.laborEntry.findMany.mockResolvedValue([
          openEntry('2026-12-08T05:10:00Z'),
        ]);

        await service.cancel('in-2', { reason: 'Falsch' });

        expect(prisma.laborEntry.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              ended_at: new Date('2026-12-08T07:00:00Z'),
            }),
          }),
        );
      });
    });

    it('leaves running order time alone while the employee stays clocked in', async () => {
      prisma.laborEntry.findMany.mockResolvedValue([
        openEntry('2026-12-08T05:10:00Z'),
      ]);

      const result = await service.correct('in', {
        occurredAt: '2026-12-08T04:45:00Z',
        reason: 'Früher gekommen',
      });

      expect(prisma.laborEntry.findMany).not.toHaveBeenCalled();
      expect(prisma.laborEntry.updateMany).not.toHaveBeenCalled();
      expect(result.pausedTasks).toBeUndefined();
    });

    it('reports no paused tasks when nothing was running', async () => {
      const result = await service.cancel('in', { reason: 'Falsch' });

      expect(prisma.laborEntry.updateMany).not.toHaveBeenCalled();
      expect(result.pausedTasks).toBeUndefined();
      expect(realtime.emitEntityUpdated).not.toHaveBeenCalled();
    });
  });

  describe('serializable retry (AUT-2237)', () => {
    const p2034 = () =>
      new Prisma.PrismaClientKnownRequestError('write conflict', {
        code: 'P2034',
        clientVersion: '7.0.0',
      });

    function failTransaction(failures: number) {
      let calls = 0;
      prisma.$transaction.mockImplementation(
        async (cb: (tx: unknown) => Promise<unknown>) => {
          calls++;
          if (calls <= failures) {
            throw p2034();
          }
          return cb(prisma);
        },
      );
    }

    it('cancel retries after P2034 and succeeds', async () => {
      setToday('2026-08-21T21:59:30Z');
      stubOriginal();
      failTransaction(1);

      await service.cancel('evt-auto', { reason: 'Falsch' });

      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      expect(prisma.attendanceEvent.create).toHaveBeenCalledTimes(1);
    });

    it('cancel answers 409 after three P2034 attempts', async () => {
      stubOriginal();
      failTransaction(3);

      await expect(
        service.cancel('evt-auto', { reason: 'Falsch' }),
      ).rejects.toMatchObject({ status: 409 });
      expect(prisma.$transaction).toHaveBeenCalledTimes(3);
      expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
    });

    it('does not retry a business error', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValueOnce(null);

      await expect(
        service.cancel('evt-x', { reason: 'Falsch' }),
      ).rejects.toMatchObject({ status: 404 });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });
  });

  describe('confirmReview (AUT-3012)', () => {
    const row = (
      id: string,
      type: (typeof T)[keyof typeof T],
      at: Date,
      extra: Record<string, unknown> = {},
    ) => ({
      ...original,
      id,
      type,
      source: AttendanceEventSource.SELF as AttendanceEventSource,
      occurred_at: at,
      review_confirmed_at: null as Date | null,
      corrections: [],
      ...extra,
    });

    it('confirms both entries of a long shift with who and when, and leaves the punches unchanged', async () => {
      stubOriginal();
      // Kommen 05:30 to Gehen 21:59 UTC: over the 12 h review threshold.
      prisma.attendanceEvent.findMany
        .mockResolvedValueOnce([clockIn, autoOut])
        .mockResolvedValueOnce([
          row('evt-in', T.CLOCK_IN, clockIn.occurred_at),
          row('evt-auto', T.CLOCK_OUT, autoOut.occurred_at, {
            source: AttendanceEventSource.AUTO_SHIFT_CLOSE,
          }),
        ]);

      await service.confirmReview('evt-auto');

      expect(identity.assertOwnerAdmin).toHaveBeenCalled();
      expect(prisma.attendanceEvent.update.mock.calls).toEqual(
        ['evt-in', 'evt-auto'].map((id) => [
          {
            where: { id, tenant_id: 'tenant-1' },
            data: {
              review_confirmed_at: expect.any(Date),
              review_confirmed_by_user_id: 'user-owner',
            },
          },
        ]),
      );
      expect(audit.recordTenantMutation).toHaveBeenCalledTimes(2);
      expect(audit.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          entityId: 'evt-auto',
          source: 'ATTENDANCE_REVIEW_CONFIRM',
          after: expect.objectContaining({
            review_confirmed_by_user_id: 'user-owner',
            review_confirmed_at: expect.any(String),
          }),
        }),
        expect.anything(),
      );
      expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
    });

    it('writes nothing when the shift is already confirmed', async () => {
      stubOriginal();
      prisma.attendanceEvent.findMany
        .mockResolvedValueOnce([clockIn, autoOut])
        .mockResolvedValueOnce([
          row('evt-auto', T.CLOCK_OUT, autoOut.occurred_at, {
            review_confirmed_at: new Date('2026-08-22T06:00:00Z'),
          }),
        ]);

      await service.confirmReview('evt-auto');

      expect(prisma.attendanceEvent.update).not.toHaveBeenCalled();
      expect(audit.recordTenantMutation).not.toHaveBeenCalled();
    });

    it('answers 404 for an entry of another tenant and writes nothing', async () => {
      prisma.attendanceEvent.findFirst.mockResolvedValue(null);

      await expect(service.confirmReview('evt-other')).rejects.toMatchObject({
        status: 404,
        response: { code: 'ATTENDANCE_EVENT_NOT_FOUND' },
      });
      expect(prisma.attendanceEvent.update).not.toHaveBeenCalled();
    });
  });
});
