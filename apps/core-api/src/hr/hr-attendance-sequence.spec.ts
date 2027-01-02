import { describe, expect, it } from 'vitest';
import { AttendanceEventType as T } from '@prisma/client';
import {
  assertNotInFuture,
  findCancelPartner,
  findSequenceViolation,
  sequenceInvalid,
  requireNote,
  assertShiftsNotTooLong,
  attendanceReviewThresholdMs,
  reviewFlaggedIds,
} from './hr-attendance-sequence.js';

const at = (hhmm: string, day = '2026-08-21') => new Date(`${day}T${hhmm}:00Z`);

describe('findSequenceViolation', () => {
  it('accepts a full valid day', () => {
    expect(
      findSequenceViolation([
        { type: T.CLOCK_IN, occurredAt: at('07:00') },
        { type: T.PAUSE, occurredAt: at('10:00') },
        { type: T.CLOCK_IN, occurredAt: at('10:15') },
        { type: T.CLOCK_OUT, occurredAt: at('15:00') },
      ]),
    ).toBeNull();
  });

  it('accepts a forgotten CLOCK_OUT of yesterday inserted before todays CLOCK_IN', () => {
    expect(
      findSequenceViolation([
        { type: T.CLOCK_IN, occurredAt: at('07:30') },
        { type: T.CLOCK_IN, occurredAt: at('06:00', '2026-08-22') },
        { type: T.CLOCK_OUT, occurredAt: at('14:30') },
      ]),
    ).toBeNull();
  });

  it('rejects a CLOCK_OUT before any CLOCK_IN', () => {
    expect(
      findSequenceViolation([{ type: T.CLOCK_OUT, occurredAt: at('07:00') }]),
    ).toMatchObject({ type: T.CLOCK_OUT });
  });

  it('rejects two events at the same instant', () => {
    expect(
      findSequenceViolation([
        { type: T.CLOCK_IN, occurredAt: at('07:00') },
        { type: T.CLOCK_OUT, occurredAt: at('07:00') },
      ]),
    ).toMatchObject({ type: T.CLOCK_OUT });
  });

  it('rejects a double CLOCK_IN', () => {
    expect(
      findSequenceViolation([
        { type: T.CLOCK_IN, occurredAt: at('07:00') },
        { type: T.CLOCK_IN, occurredAt: at('08:00') },
      ]),
    ).toMatchObject({ type: T.CLOCK_IN });
  });
});

describe('requireNote', () => {
  it('trims and returns a note', () => {
    expect(requireNote('  Vergessen  ')).toBe('Vergessen');
  });

  it('rejects blank and missing notes with ATTENDANCE_NOTE_REQUIRED', () => {
    for (const value of ['   ', '', null, undefined]) {
      expect(() => requireNote(value)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'ATTENDANCE_NOTE_REQUIRED',
          }),
        }),
      );
    }
  });
});

describe('assertNotInFuture', () => {
  const now = new Date('2026-08-21T10:00:00Z');

  it('accepts past times and times within the 2 minute tolerance', () => {
    expect(() => assertNotInFuture(at('09:00'), now)).not.toThrow();
    expect(() => assertNotInFuture(at('10:02'), now)).not.toThrow();
  });

  it('rejects times beyond the tolerance with HR_ATTENDANCE_OCCURRED_AT_IN_FUTURE', () => {
    expect(() => assertNotInFuture(at('10:03'), now)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'HR_ATTENDANCE_OCCURRED_AT_IN_FUTURE',
        }),
      }),
    );
  });
});

describe('findCancelPartner', () => {
  const day = [
    { id: 'in-1', type: T.CLOCK_IN },
    { id: 'pause', type: T.PAUSE },
    { id: 'in-2', type: T.CLOCK_IN },
    { id: 'out', type: T.CLOCK_OUT },
  ];

  it.each([
    ['pause', 'in-2'],
    ['out', 'in-2'],
    ['in-2', 'pause'],
  ])('pairs %s with %s', (id, partner) => {
    expect(findCancelPartner(day, id)?.id).toBe(partner);
  });

  it('pairs a lone shift Kommen with its Gehen', () => {
    expect(
      findCancelPartner(
        [
          { id: 'a', type: T.CLOCK_IN },
          { id: 'b', type: T.CLOCK_OUT },
        ],
        'a',
      )?.id,
    ).toBe('b');
  });

  it('has no partner for a Kommen followed by a Pause or for an unknown id', () => {
    expect(findCancelPartner(day, 'in-1')).toBeNull();
    expect(findCancelPartner(day, 'nope')).toBeNull();
  });
});

describe('sequenceInvalid', () => {
  it('names the conflicting entry with id, type and local time', () => {
    const error = sequenceInvalid(
      { id: 'evt-1', type: T.CLOCK_IN, occurredAt: at('12:30', '2026-12-08') },
      'Europe/Vienna',
    );
    expect(error.getResponse()).toMatchObject({
      code: 'ATTENDANCE_SEQUENCE_INVALID',
      conflictingEventId: 'evt-1',
      conflictingType: T.CLOCK_IN,
      conflictingAt: '08.12. 13:30',
    });
  });
});

describe('shift length helpers (AUT-2589)', () => {
  const ev = (id: string, type: T, at: string) => ({
    id,
    type,
    occurredAt: new Date(at),
  });
  const shift = (hours: number, minutes = 0) => [
    ev('a', T.CLOCK_IN, '2026-11-10T06:00:00Z'),
    ev(
      'b',
      T.CLOCK_OUT,
      new Date(
        Date.parse('2026-11-10T06:00:00Z') + (hours * 60 + minutes) * 60_000,
      ).toISOString(),
    ),
  ];

  it('rejects over 24 h, accepts exactly 24 h', () => {
    expect(() =>
      assertShiftsNotTooLong(shift(24), [at('08:00', '2026-11-10')]),
    ).not.toThrow();
    expect(() =>
      assertShiftsNotTooLong(shift(24, 1), [at('08:00', '2026-11-10')]),
    ).toThrow(expect.objectContaining({ status: 400 }));
  });

  it('ignores an older stored long shift that the change does not touch', () => {
    const stored = [
      ...shift(27),
      ev('c', T.CLOCK_IN, '2026-11-20T06:00:00Z'),
      ev('d', T.CLOCK_OUT, '2026-11-20T10:00:00Z'),
    ];
    expect(() =>
      assertShiftsNotTooLong(stored, [at('08:00', '2026-11-20')]),
    ).not.toThrow();
    expect(() =>
      assertShiftsNotTooLong(stored, [at('08:00', '2026-11-11')]),
    ).toThrow(expect.objectContaining({ status: 400 }));
  });

  it('flags from the threshold on, never at or below it', () => {
    expect([...reviewFlaggedIds(shift(12), 12 * 3_600_000)]).toEqual([]);
    expect([...reviewFlaggedIds(shift(12, 1), 12 * 3_600_000)].sort()).toEqual([
      'a',
      'b',
    ]);
  });

  it('reads the threshold from the env value and falls back to 12 h', () => {
    expect(attendanceReviewThresholdMs('10')).toBe(10 * 3_600_000);
    expect(attendanceReviewThresholdMs('x')).toBe(12 * 3_600_000);
    expect(attendanceReviewThresholdMs(undefined)).toBe(12 * 3_600_000);
  });
});
