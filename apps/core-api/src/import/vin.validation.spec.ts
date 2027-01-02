import { describe, expect, it } from 'vitest';
import {
  isAcceptedVehicleVin,
  isValidVinCheckDigit,
  isValidVinFormat,
  normalizeVin,
} from './vin.validation.js';

describe('vin.validation', () => {
  it('rejects invalid charset and length', () => {
    expect(isValidVinFormat('SHORT')).toBe(false);
    expect(isValidVinFormat('1HGCM82633A00435I')).toBe(false);
  });

  it('normalizes VIN to uppercase without spaces', () => {
    expect(normalizeVin(' 1hgcm82633a004352 ')).toBe('1HGCM82633A004352');
  });

  it('validates check digit for a known-good VIN', () => {
    expect(isValidVinFormat('1HGCM82633A004352')).toBe(true);
    expect(isValidVinCheckDigit('1HGCM82633A004352')).toBe(true);
  });

  it.each([
    ['8113456', 1968, true],
    ['12345', 1900, true],
    ['WVWZZZ1KZ8W12345', 1980, true],
    ['8113456', 1981, false],
    ['WVWZZZ1KZ8W12345', 2019, false],
    ['8113456', 0, false],
    ['8113456', undefined, false],
    ['1234', 1968, false],
    ['81134O6', 1968, false],
    ['1HGCM82633A004352', 2019, true],
  ])('accepts %s for build year %s: %s (AUT-3647)', (vin, year, accepted) => {
    expect(isAcceptedVehicleVin(vin, year)).toBe(accepted);
  });
});
