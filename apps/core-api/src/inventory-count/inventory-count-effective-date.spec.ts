import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  assertEffectiveDateInRange,
  effectiveDateBounds,
} from './inventory-count-effective-date.js';

const NOW = new Date('2026-12-13T10:00:00.000Z');

describe('inventory count effective date range (AUT-2127)', () => {
  it('spans today minus one year to today plus three months', () => {
    expect(effectiveDateBounds(NOW)).toEqual({
      min: '2025-12-13',
      max: '2027-03-13',
    });
  });

  it('uses the Vienna day around the UTC midnight boundary', () => {
    const lateNewYearsEve = new Date('2026-12-31T23:30:00.000Z');
    expect(effectiveDateBounds(lateNewYearsEve).min).toBe('2026-01-01');
  });

  it('clamps a missing day of the target month', () => {
    expect(effectiveDateBounds(new Date('2026-11-30T12:00:00.000Z')).max).toBe(
      '2027-02-28',
    );
  });

  it('accepts both edge days and today', () => {
    expect(() => assertEffectiveDateInRange('2025-12-13', NOW)).not.toThrow();
    expect(() => assertEffectiveDateInRange('2026-12-13', NOW)).not.toThrow();
    expect(() => assertEffectiveDateInRange('2027-03-13', NOW)).not.toThrow();
  });

  it.each(['2099-12-31', '2019-01-01', '2025-12-12', '2027-03-14'])(
    'rejects %s with the stable error code and the allowed range',
    (day) => {
      try {
        assertEffectiveDateInRange(day, NOW);
        throw new Error('expected rejection');
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toMatchObject({
          code: 'INVENTORY_COUNT_EFFECTIVE_DATE_OUT_OF_RANGE',
          minDate: '2025-12-13',
          maxDate: '2027-03-13',
        });
      }
    },
  );
});
