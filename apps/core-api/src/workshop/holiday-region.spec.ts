import { describe, expect, it } from 'vitest';
import { findHolidayRegionError } from './holiday-region.js';

describe('findHolidayRegionError', () => {
  it('accepts matching country/region and empty region', () => {
    expect(findHolidayRegionError('AT', 'AT-9')).toBeNull();
    expect(findHolidayRegionError('DE', 'DE-BY')).toBeNull();
    expect(findHolidayRegionError('AT', null)).toBeNull();
    expect(findHolidayRegionError('AT', '')).toBeNull();
  });

  it('rejects unknown country and mismatching region', () => {
    expect(findHolidayRegionError('XX', null)?.field).toBe(
      'holidayCountryIso',
    );
    expect(findHolidayRegionError('AT', 'DE-BY')?.field).toBe(
      'holidaySubdivisionCode',
    );
    expect(findHolidayRegionError('AT', 'AT-10')?.field).toBe(
      'holidaySubdivisionCode',
    );
  });
});
