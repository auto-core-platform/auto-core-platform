import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { resolveReversalDay } from './reversal-day.js';

const day = (value: Date) => value.toISOString().slice(0, 10);

describe('resolveReversalDay (AUT-4612)', () => {
  const today = '2026-03-10';

  it('takes today when no day is named', () => {
    expect(day(resolveReversalDay(undefined, ['2026-01-28'], today))).toBe(
      today,
    );
  });

  it.each(['2026-01-28', '2026-02-06', today])(
    'takes the named day %s from the payment day up to today',
    (requested) => {
      expect(day(resolveReversalDay(requested, ['2026-01-28'], today))).toBe(
        requested,
      );
    },
  );

  it.each([
    ['before the payment', '2026-01-27'],
    ['before the latest of several payments', '2026-01-29'],
    ['in the future', '2026-03-11'],
  ])('refuses a day %s', (_case, requested) => {
    const days =
      requested === '2026-01-29'
        ? ['2026-01-28', '2026-01-30']
        : ['2026-01-28'];
    expect(() => resolveReversalDay(requested, days, today)).toThrow(
      BadRequestException,
    );
  });
});
