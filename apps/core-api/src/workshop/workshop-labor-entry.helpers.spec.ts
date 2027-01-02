import { describe, expect, it } from 'vitest';
import { AttendanceEventType as T } from '@prisma/client';
import {
  isOutsideAttendance,
  resolveCorrectedInterval,
} from './workshop-labor-entry.helpers.js';

const at = (iso: string) => new Date(iso);
const day = [
  { type: T.CLOCK_IN, occurredAt: at('2026-08-21T05:00:00Z') },
  { type: T.CLOCK_OUT, occurredAt: at('2026-08-21T14:00:00Z') },
];
const now = at('2026-08-22T08:00:00Z');

describe('isOutsideAttendance (AUT-3001)', () => {
  it('is false for time inside the shift', () => {
    expect(
      isOutsideAttendance(
        {
          startedAt: at('2026-08-21T06:00:00Z'),
          endedAt: at('2026-08-21T14:00:00Z'),
        },
        day,
        now,
      ),
    ).toBe(false);
  });

  it('is true for time that runs past the leave (forgotten clock-out)', () => {
    expect(
      isOutsideAttendance(
        {
          startedAt: at('2026-08-21T06:00:00Z'),
          endedAt: at('2026-08-21T21:59:00Z'),
        },
        day,
        now,
      ),
    ).toBe(true);
  });

  it('is true without any attendance', () => {
    expect(
      isOutsideAttendance(
        {
          startedAt: at('2026-08-21T06:00:00Z'),
          endedAt: at('2026-08-21T07:00:00Z'),
        },
        [],
        now,
      ),
    ).toBe(true);
  });

  it('counts an open shift until now', () => {
    expect(
      isOutsideAttendance(
        { startedAt: at('2026-08-22T06:00:00Z'), endedAt: null },
        [{ type: T.CLOCK_IN, occurredAt: at('2026-08-22T05:00:00Z') }],
        now,
      ),
    ).toBe(false);
  });
});

describe('resolveCorrectedInterval (AUT-3001)', () => {
  const current = { startedAt: at('2026-08-21T06:00:00Z') };

  it('keeps the start when omitted', () => {
    expect(
      resolveCorrectedInterval(
        current,
        { endedAt: '2026-08-21T14:00:00Z' },
        now,
      ),
    ).toEqual({
      startedAt: current.startedAt,
      endedAt: at('2026-08-21T14:00:00Z'),
    });
  });

  it('rejects an end before the start', () => {
    expect(() =>
      resolveCorrectedInterval(
        current,
        { endedAt: '2026-08-21T05:00:00Z' },
        now,
      ),
    ).toThrow('The end must be after the start');
  });

  it('rejects an end in the future', () => {
    expect(() =>
      resolveCorrectedInterval(
        current,
        { endedAt: '2026-08-23T05:00:00Z' },
        now,
      ),
    ).toThrow('must not be in the future');
  });
});
