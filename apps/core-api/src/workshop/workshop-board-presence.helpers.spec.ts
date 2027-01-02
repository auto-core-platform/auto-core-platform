import { describe, expect, it, vi } from 'vitest';
import { AttendanceEventType } from '@prisma/client';
import {
  BoardPresenceStatus,
  derivePresenceFromEvents,
  canReadBoardAttendance,
  loadBoardPresence,
} from './workshop-board-presence.helpers.js';

const at = (iso: string) => new Date(iso);
const today = new Date('2026-12-10T00:00:00.000Z');

describe('derivePresenceFromEvents (AUT-1868)', () => {
  it('is not present without events', () => {
    expect(derivePresenceFromEvents([])).toEqual({
      presenceStatus: BoardPresenceStatus.NOT_PRESENT,
      presentSince: null,
    });
  });

  it('keeps the first clock-in of the open run as "since" across a pause', () => {
    const result = derivePresenceFromEvents([
      {
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: at('2026-12-10T06:02:00Z'),
      },
      {
        type: AttendanceEventType.PAUSE,
        occurred_at: at('2026-12-10T09:00:00Z'),
      },
      {
        type: AttendanceEventType.CLOCK_IN,
        occurred_at: at('2026-12-10T09:15:00Z'),
      },
    ]);
    expect(result).toEqual({
      presenceStatus: BoardPresenceStatus.PRESENT,
      presentSince: '2026-12-10T06:02:00.000Z',
    });
  });

  it('reports pause and doctor as their own states', () => {
    const clockIn = {
      type: AttendanceEventType.CLOCK_IN,
      occurred_at: at('2026-12-10T06:00:00Z'),
    };
    expect(
      derivePresenceFromEvents([
        clockIn,
        {
          type: AttendanceEventType.PAUSE,
          occurred_at: at('2026-12-10T09:00:00Z'),
        },
      ]).presenceStatus,
    ).toBe(BoardPresenceStatus.PAUSED);
    expect(
      derivePresenceFromEvents([
        clockIn,
        {
          type: AttendanceEventType.DOCTOR,
          occurred_at: at('2026-12-10T09:00:00Z'),
        },
      ]).presenceStatus,
    ).toBe(BoardPresenceStatus.AT_DOCTOR);
  });

  it('is not present after clock-out', () => {
    expect(
      derivePresenceFromEvents([
        {
          type: AttendanceEventType.CLOCK_IN,
          occurred_at: at('2026-12-09T06:00:00Z'),
        },
        {
          type: AttendanceEventType.CLOCK_OUT,
          occurred_at: at('2026-12-09T15:00:00Z'),
        },
      ]),
    ).toEqual({
      presenceStatus: BoardPresenceStatus.NOT_PRESENT,
      presentSince: null,
    });
  });
});

describe('loadBoardPresence (AUT-1868)', () => {
  const build = (events: unknown[], leaves: unknown[]) => {
    const prisma = {
      attendanceEvent: { findMany: vi.fn().mockResolvedValue(events) },
      leaveRequest: { findMany: vi.fn().mockResolvedValue(leaves) },
    };
    return prisma;
  };

  it('scopes both queries to the tenant and the requested mechanics', async () => {
    const prisma = build([], []);
    await loadBoardPresence(prisma as never, 'tenant-1', ['m1'], today, true);
    expect(
      prisma.attendanceEvent.findMany.mock.calls[0][0].where,
    ).toMatchObject({
      tenant_id: 'tenant-1',
      employee_id: { in: ['m1'] },
    });
    expect(prisma.leaveRequest.findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-1',
      employee_id: { in: ['m1'] },
      status: 'BOOKED',
    });
  });

  it('marks booked leave as ON_LEAVE with the end date, clocked-in wins over leave', async () => {
    const prisma = build(
      [
        {
          employee_id: 'in',
          type: 'CLOCK_IN',
          occurred_at: at('2026-12-10T06:02:00Z'),
        },
      ],
      [
        { employee_id: 'leave', end_on: new Date('2026-12-10T00:00:00Z') },
        { employee_id: 'leave', end_on: new Date('2026-12-12T00:00:00Z') },
        { employee_id: 'in', end_on: new Date('2026-12-11T00:00:00Z') },
      ],
    );
    const result = await loadBoardPresence(
      prisma as never,
      't',
      ['leave', 'in', 'none'],
      today,
      true,
    );
    expect(result.get('leave')).toMatchObject({
      presenceStatus: BoardPresenceStatus.ON_LEAVE,
      leaveUntil: '2026-12-12',
    });
    expect(result.get('in')?.presenceStatus).toBe(BoardPresenceStatus.PRESENT);
    expect(result.get('none')).toEqual({
      presenceStatus: BoardPresenceStatus.NOT_PRESENT,
      presentSince: null,
      leaveUntil: null,
      leaveDayPart: null,
    });
  });

  it('returns leaveDayPart for half-day leave', async () => {
    const prisma = build(
      [],
      [
        {
          employee_id: 'half',
          end_on: new Date('2026-12-10T00:00:00Z'),
          day_part: 'MORNING',
        },
      ],
    );
    const result = await loadBoardPresence(
      prisma as never,
      't',
      ['half'],
      today,
      true,
    );
    expect(result.get('half')).toEqual({
      presenceStatus: BoardPresenceStatus.ON_LEAVE,
      presentSince: null,
      leaveUntil: '2026-12-10',
      leaveDayPart: 'MORNING',
    });
  });

  it('AUT-3751: neither reads nor returns the kind of leave, for any caller', async () => {
    for (const canReadAttendance of [true, false]) {
      const prisma = build(
        [],
        [
          {
            employee_id: 'sick',
            end_on: new Date('2026-12-12T00:00:00Z'),
            leave_type: 'SICK',
          },
        ],
      );
      const result = await loadBoardPresence(
        prisma as never,
        't',
        ['sick'],
        today,
        canReadAttendance,
      );
      expect(prisma.leaveRequest.findMany.mock.calls[0][0].select).toEqual({
        employee_id: true,
        end_on: true,
        day_part: true,
      });
      expect(result.get('sick')).toEqual({
        presenceStatus: BoardPresenceStatus.ON_LEAVE,
        presentSince: null,
        leaveUntil: '2026-12-12',
        leaveDayPart: 'FULL',
      });
    }
  });

  it('skips queries without mechanics', async () => {
    const prisma = build([], []);
    expect(
      (await loadBoardPresence(prisma as never, 't', [], today, true)).size,
    ).toBe(0);
    expect(prisma.attendanceEvent.findMany).not.toHaveBeenCalled();
    expect(prisma.leaveRequest.findMany).not.toHaveBeenCalled();
  });

  it('keeps clock-in time, pause and doctor away from callers without hr.attendance.read', async () => {
    const prisma = build(
      [
        {
          employee_id: 'in',
          type: 'CLOCK_IN',
          occurred_at: at('2026-12-10T06:02:00Z'),
        },
        {
          employee_id: 'in',
          type: 'DOCTOR',
          occurred_at: at('2026-12-10T08:00:00Z'),
        },
      ],
      [{ employee_id: 'leave', end_on: new Date('2026-12-12T00:00:00Z') }],
    );
    const result = await loadBoardPresence(
      prisma as never,
      't',
      ['in', 'leave'],
      today,
      false,
    );
    expect(prisma.attendanceEvent.findMany).not.toHaveBeenCalled();
    expect(result.get('in')).toEqual({
      presenceStatus: BoardPresenceStatus.UNKNOWN,
      presentSince: null,
      leaveUntil: null,
      leaveDayPart: null,
    });
    expect(result.get('leave')).toEqual({
      presenceStatus: BoardPresenceStatus.ON_LEAVE,
      presentSince: null,
      leaveUntil: '2026-12-12',
      leaveDayPart: 'FULL',
    });
  });
});

describe('canReadBoardAttendance (AUT-1868)', () => {
  it.each([
    ['OWNER', true],
    ['ADMIN', true],
    ['SALES', false],
    ['DEMO', false],
    ['MECHANIC', false],
    [undefined, false],
  ])('%s -> %s', (role, expected) => {
    expect(canReadBoardAttendance(role)).toBe(expected);
  });
});
