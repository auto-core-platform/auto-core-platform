import { Test } from '@nestjs/testing';
import { AttendanceEventType as T } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { HrAttendanceShiftService } from './hr-attendance-shift.service.js';
import { HrIdentityService } from './hr-identity.service.js';

const at = (hhmm: string, day = '2026-12-09') =>
  new Date(`${day}T${hhmm}:00Z`).toISOString();
const dto = {
  employeeId: 'emp-1',
  clockInAt: at('07:00'),
  clockOutAt: at('15:00'),
  note: 'Vergessen',
};
// a later shift on 11.12. already exists
const later = [
  {
    id: 'l-in',
    type: T.CLOCK_IN,
    occurred_at: new Date(at('07:00', '2026-12-11')),
  },
  {
    id: 'l-out',
    type: T.CLOCK_OUT,
    occurred_at: new Date(at('15:00', '2026-12-11')),
  },
].map((e) => ({ ...e, createdAt: e.occurred_at }));

describe('HrAttendanceShiftService (AUT-2399)', () => {
  let service: HrAttendanceShiftService;
  let prisma: {
    $transaction: jest.Mock;
    $executeRaw: jest.Mock;
    employee: { findFirst: jest.Mock };
    site: { findFirst: jest.Mock };
    employeeWorkSchedule: { findFirst: jest.Mock };
    attendanceEvent: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      create: jest.Mock;
      findFirstOrThrow: jest.Mock;
    };
  };
  let audit: { recordTenantMutation: jest.Mock };

  beforeEach(async () => {
    let n = 0;
    prisma = {
      $transaction: jest.fn(async (cb: (tx: unknown) => unknown) => cb(prisma)),
      $executeRaw: jest.fn().mockResolvedValue(1),
      employee: { findFirst: jest.fn().mockResolvedValue({ id: 'emp-1' }) },
      site: {
        findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
      },
      employeeWorkSchedule: { findFirst: jest.fn().mockResolvedValue(null) },
      attendanceEvent: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue(later),
        create: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ id: `new-${++n}`, ...data }),
          ),
        findFirstOrThrow: jest.fn().mockResolvedValue({
          id: 'new-2',
          employee_id: 'emp-1',
          type: T.CLOCK_OUT,
          source: 'MANAGER',
          occurred_at: new Date(dto.clockOutAt),
          note: 'Vergessen',
          createdAt: new Date(),
          corrects_event_id: null,
          voids_original: false,
          corrections: [],
        }),
      },
    };
    audit = { recordTenantMutation: jest.fn().mockResolvedValue(undefined) };
    const module = await Test.createTestingModule({
      providers: [
        HrAttendanceShiftService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: HrIdentityService,
          useValue: { assertOwnerAdmin: jest.fn() },
        },
        { provide: AuditService, useValue: audit },
        {
          provide: TenantContextService,
          useValue: { getTenantId: jest.fn().mockResolvedValue('tenant-1') },
        },
      ],
    }).compile();
    service = module.get(HrAttendanceShiftService);
  });

  it('fills a gap before a later shift: Kommen and Gehen in one transaction, audited', async () => {
    await service.createShift(dto);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(
      prisma.attendanceEvent.create.mock.calls.map(([a]) => a.data.type),
    ).toEqual([T.CLOCK_IN, T.CLOCK_OUT]);
    expect(audit.recordTenantMutation).toHaveBeenCalledTimes(2);
    expect(audit.recordTenantMutation).toHaveBeenLastCalledWith(
      expect.objectContaining({
        after: expect.objectContaining({
          type: T.CLOCK_OUT,
          reason: 'Vergessen',
        }),
      }),
      prisma,
    );
  });

  it('AUT-2590: adds a shift for an inactive employee (employee lookup has no is_active filter)', async () => {
    await service.createShift(dto);

    expect(prisma.employee.findFirst).toHaveBeenCalledWith({
      where: { id: dto.employeeId, tenant_id: 'tenant-1' },
      select: { id: true },
    });
    expect(prisma.attendanceEvent.create).toHaveBeenCalledTimes(2);
  });

  it('writes breaks as Pause plus Kommen pairs', async () => {
    await service.createShift({
      ...dto,
      breaks: [{ startAt: at('12:00'), endAt: at('12:30') }],
    });

    expect(
      prisma.attendanceEvent.create.mock.calls.map(([a]) => a.data.type),
    ).toEqual([T.CLOCK_IN, T.PAUSE, T.CLOCK_IN, T.CLOCK_OUT]);
  });

  it('rejects a shift over 24 hours with ATTENDANCE_SHIFT_TOO_LONG', async () => {
    await expect(
      service.createShift({ ...dto, clockOutAt: at('08:00', '2026-12-10') }),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'ATTENDANCE_SHIFT_TOO_LONG' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects Gehen before Kommen and a missing note', async () => {
    await expect(
      service.createShift({ ...dto, clockOutAt: at('06:00') }),
    ).rejects.toMatchObject({ response: { code: 'ATTENDANCE_SHIFT_INVALID' } });
    await expect(
      service.createShift({ ...dto, note: ' ' }),
    ).rejects.toMatchObject({ response: { code: 'ATTENDANCE_NOTE_REQUIRED' } });
  });

  it('names the overlapping entry when the shift collides with an existing one', async () => {
    await expect(
      service.createShift({
        ...dto,
        clockInAt: at('06:00', '2026-12-11'),
        clockOutAt: at('10:00', '2026-12-11'),
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        code: 'ATTENDANCE_SEQUENCE_INVALID',
        conflictingType: expect.any(String),
        conflictingAt: expect.stringMatching(/^11\.12\. /),
      },
    });
    expect(prisma.attendanceEvent.create).not.toHaveBeenCalled();
  });
});
