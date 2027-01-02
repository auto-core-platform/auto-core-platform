import { describe, expect, it } from 'vitest';
import {
  formatVehicleHeading,
  knownVehicleYear,
} from './vehicle-incomplete.util.js';

const escape = (value: string | number) => String(value);

describe('vehicle-incomplete.util (AUT-1882)', () => {
  it('treats year 0 and missing years as unknown', () => {
    expect(knownVehicleYear(0)).toBeNull();
    expect(knownVehicleYear(null)).toBeNull();
    expect(knownVehicleYear(2018)).toBe(2018);
  });

  it('formats headings without placeholders for an incomplete vehicle', () => {
    expect(formatVehicleHeading({ make: '', model: '', year: 0 }, escape)).toBe(
      '',
    );
    expect(
      formatVehicleHeading({ make: 'VW', model: 'Golf', year: 0 }, escape),
    ).toBe('VW Golf');
    expect(
      formatVehicleHeading({ make: 'VW', model: 'Golf', year: 2018 }, escape),
    ).toBe('VW Golf (2018)');
  });
});
