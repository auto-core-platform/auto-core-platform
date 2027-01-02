import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  assertVehicleYear,
  maxVehicleYear,
  VEHICLE_YEAR_OUT_OF_RANGE_CODE,
} from './vehicle-year.validation.js';

describe('vehicle year validation', () => {
  const now = new Date('2026-12-09T10:00:00Z');

  it('allows up to the current year plus one', () => {
    expect(maxVehicleYear(now)).toBe(2027);
    expect(() => assertVehicleYear(2027, now)).not.toThrow();
    expect(() => assertVehicleYear(1900, now)).not.toThrow();
    expect(() => assertVehicleYear(undefined, now)).not.toThrow();
  });

  it('uses the Vienna year across the UTC new-year boundary', () => {
    const viennaNewYear = new Date('2026-12-31T23:30:00Z');
    expect(maxVehicleYear(viennaNewYear)).toBe(2028);
  });

  it.each([2099, 2028, 1899])('rejects %i with a coded 400', (year) => {
    try {
      assertVehicleYear(year, now);
      throw new Error('expected rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: VEHICLE_YEAR_OUT_OF_RANGE_CODE,
        field: 'year',
      });
    }
  });
});
