import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import {
  AttendanceEventSource,
  AttendanceEventType as T,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { HrAttendanceCorrectionService } from './hr-attendance-correction.service.js';
import { HrIdentityService } from './hr-identity.service.js';

const original = {
  id: 'evt-auto',
  tenant_id: 'tenant-1',
  employee_id: 'emp-1',
  type: T.CLOCK_OUT,
  source: AttendanceEventSource.AUTO_SHIFT_CLOSE,
  occurred_at: new Date('2026-08-21T21:59:00Z'),
  note: null,
  createdAt: new Date('2026-08-21T21:59:00Z'),
  corrects_event_id: null,
  voids_original: false,
  corrections: [] as { voids_original: boolean }[],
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
    attendanceEvent: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      create: jest.Mock;
      findFirstOrThrow: jest.Mock;
    };
  };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn(async (cb: (tx: unknown) => unknown) => cb(prisma)),
      attendanceEvent: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([clockIn, autoOut]),
        create: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ id: 'evt-new', ...data }),
          ),
        findFirstOrThrow: jest
          .fn()
          .mockResolvedValue({ ...original, corrections: [] }),
      },
    };
    identity = { assertOwnerAdmin: jest.fn() };
    const module = await Test.createTestingModule({
      providers: [
        HrAttendanceCorrectionService,
        { provide: PrismaService, useValue: prisma },
        { provide: HrIdentityService, useValue: identity },
        {
          provide: TenantContextService,
          useValue: { getTenantId: jest.fn().mockResolvedValue('tenant-1') },
        },
      ],
    }).compile();
    service = module.get(HrAttendanceCorrectionService);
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
    prisma.attendanceEvent.findMany.mockResolvedValue([clockIn, autoOut]);

    // cancelling the CLOCK_OUT leaves a lone CLOCK_IN, which is a valid open shift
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

  it('returns ATTENDANCE_EVENT_ALREADY_CANCELLED for a cancelled event', async () => {
    stubOriginal({ corrections: [{ voids_original: true }] });

    await expect(
      service.cancel('evt-auto', { reason: 'nochmal' }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'ATTENDANCE_EVENT_ALREADY_CANCELLED' },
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
});
