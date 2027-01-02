import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  assertScheduleWindowPlausible,
  parseScheduleInstant,
} from './workshop-schedule-instant.js';

const NOW = new Date('2026-12-14T12:00:00.000Z');

function codeOf(fn: () => void): string | undefined {
  try {
    fn();
  } catch (error) {
    return (
      (error as BadRequestException).getResponse() as { code?: string }
    ).code;
  }
  return undefined;
}

describe('parseScheduleInstant', () => {
  it('reads a plain date as midnight Europe/Vienna', () => {
    expect(parseScheduleInstant('2026-12-21').toISOString()).toBe(
      '2026-12-20T23:00:00.000Z',
    );
  });

  it('reads a date-time without zone as Vienna wall-clock time', () => {
    expect(parseScheduleInstant('2026-12-21T08:00:00').toISOString()).toBe(
      '2026-12-21T07:00:00.000Z',
    );
    expect(parseScheduleInstant('2026-07-21T08:00').toISOString()).toBe(
      '2026-07-21T06:00:00.000Z',
    );
  });

  it('keeps an explicit offset or Z', () => {
    expect(parseScheduleInstant('2026-12-21T08:00:00Z').toISOString()).toBe(
      '2026-12-21T08:00:00.000Z',
    );
    expect(
      parseScheduleInstant('2026-12-21T08:00:00+02:00').toISOString(),
    ).toBe('2026-12-21T06:00:00.000Z');
  });

  it('returns an invalid date for garbage and impossible dates', () => {
    expect(parseScheduleInstant('nope').getTime()).toBeNaN();
    expect(parseScheduleInstant('2026-02-30').getTime()).toBeNaN();
    expect(parseScheduleInstant('2026-12-21T25:00:00').getTime()).toBeNaN();
  });
});

describe('assertScheduleWindowPlausible', () => {
  const at = (iso: string) => new Date(iso);

  it('accepts a normal and a multi-day window', () => {
    expect(() =>
      assertScheduleWindowPlausible(
        at('2026-12-21T07:00:00Z'),
        at('2026-12-23T15:00:00Z'),
        NOW,
      ),
    ).not.toThrow();
  });

  it('rejects year 9999', () => {
    expect(
      codeOf(() =>
        assertScheduleWindowPlausible(
          at('9999-12-21T07:00:00Z'),
          at('9999-12-21T09:00:00Z'),
          NOW,
        ),
      ),
    ).toBe('WORKSHOP_DATE_OUT_OF_RANGE');
  });

  it('rejects a start more than a year back and an end beyond two years', () => {
    expect(
      codeOf(() =>
        assertScheduleWindowPlausible(
          at('2025-12-01T07:00:00Z'),
          at('2025-12-01T09:00:00Z'),
          NOW,
        ),
      ),
    ).toBe('WORKSHOP_DATE_OUT_OF_RANGE');
    expect(
      codeOf(() =>
        assertScheduleWindowPlausible(
          at('2028-12-20T07:00:00Z'),
          at('2028-12-20T09:00:00Z'),
          NOW,
        ),
      ),
    ).toBe('WORKSHOP_DATE_OUT_OF_RANGE');
  });

  it('rejects 400 days but allows exactly 14 days', () => {
    expect(
      codeOf(() =>
        assertScheduleWindowPlausible(
          at('2026-12-21T07:00:00Z'),
          at('2028-01-25T07:00:00Z'),
          NOW,
        ),
      ),
    ).toBe('WORKSHOP_DURATION_TOO_LONG');
    expect(() =>
      assertScheduleWindowPlausible(
        at('2026-12-21T07:00:00Z'),
        at('2027-01-04T07:00:00Z'),
        NOW,
      ),
    ).not.toThrow();
    expect(
      codeOf(() =>
        assertScheduleWindowPlausible(
          at('2026-12-21T07:00:00Z'),
          at('2027-01-04T07:00:01Z'),
          NOW,
        ),
      ),
    ).toBe('WORKSHOP_DURATION_TOO_LONG');
  });
});
