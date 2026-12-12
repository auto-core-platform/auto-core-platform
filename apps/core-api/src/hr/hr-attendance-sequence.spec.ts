import { AttendanceEventType as T } from '@prisma/client';
import {
  assertNotInFuture,
  findSequenceViolation,
  requireNote,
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
    ).toBe(T.CLOCK_OUT);
  });

  it('rejects two events at the same instant', () => {
    expect(
      findSequenceViolation([
        { type: T.CLOCK_IN, occurredAt: at('07:00') },
        { type: T.CLOCK_OUT, occurredAt: at('07:00') },
      ]),
    ).toBe(T.CLOCK_OUT);
  });

  it('rejects a double CLOCK_IN', () => {
    expect(
      findSequenceViolation([
        { type: T.CLOCK_IN, occurredAt: at('07:00') },
        { type: T.CLOCK_IN, occurredAt: at('08:00') },
      ]),
    ).toBe(T.CLOCK_IN);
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
