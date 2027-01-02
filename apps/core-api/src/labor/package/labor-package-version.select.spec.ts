import { describe, expect, it } from 'vitest';
import {
  selectPackageVersion,
  versionFitsVehicle,
  windowsOverlap,
  type PackageVersionWindow,
} from './labor-package-version.select.js';
import { businessDayInTimeZone } from './labor-package-business-day.js';

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

function version(
  overrides: Partial<PackageVersionWindow> & { version: number },
): PackageVersionWindow {
  return {
    id: `v${overrides.version}`,
    valid_from: d('2026-01-01'),
    valid_to: null,
    fit_make: null,
    fit_model: null,
    fit_year_from: null,
    fit_year_to: null,
    ...overrides,
  };
}

const golf = { make: 'Volkswagen', model: 'Golf', year: 2019 };

describe('selectPackageVersion', () => {
  const v1 = version({ version: 1, valid_to: d('2026-06-30') });
  const v2 = version({ version: 2, valid_from: d('2026-07-01') });

  it('picks the version valid on the business date (inclusive bounds)', () => {
    expect(selectPackageVersion([v1, v2], d('2026-06-30'), golf)?.id).toBe(
      'v1',
    );
    expect(selectPackageVersion([v1, v2], d('2026-07-01'), golf)?.id).toBe(
      'v2',
    );
  });

  it('returns null before the first and after the last validity window', () => {
    const closed = version({ version: 1, valid_to: d('2026-03-31') });
    expect(selectPackageVersion([closed], d('2025-12-31'), golf)).toBeNull();
    expect(selectPackageVersion([closed], d('2026-04-01'), golf)).toBeNull();
  });

  it('skips a valid version whose fitment does not match the vehicle', () => {
    const bmw = version({ version: 3, fit_make: 'BMW' });
    expect(selectPackageVersion([bmw], d('2026-08-01'), golf)).toBeNull();
  });
});

describe('versionFitsVehicle', () => {
  const open = version({ version: 1 });

  it('fits any vehicle when no limit is set', () => {
    expect(versionFitsVehicle(open, golf)).toBe(true);
  });

  it('matches make and model case-insensitively', () => {
    expect(
      versionFitsVehicle(
        { ...open, fit_make: 'volkswagen', fit_model: 'GOLF' },
        golf,
      ),
    ).toBe(true);
    expect(versionFitsVehicle({ ...open, fit_model: 'Polo' }, golf)).toBe(
      false,
    );
  });

  it('applies inclusive year bounds', () => {
    expect(
      versionFitsVehicle(
        { ...open, fit_year_from: 2019, fit_year_to: 2019 },
        golf,
      ),
    ).toBe(true);
    expect(versionFitsVehicle({ ...open, fit_year_from: 2020 }, golf)).toBe(
      false,
    );
    expect(versionFitsVehicle({ ...open, fit_year_to: 2018 }, golf)).toBe(
      false,
    );
  });
});

describe('windowsOverlap', () => {
  it('detects shared days and treats an open end as unbounded', () => {
    const a = { valid_from: d('2026-01-01'), valid_to: d('2026-06-30') };
    expect(
      windowsOverlap(a, { valid_from: d('2026-06-30'), valid_to: null }),
    ).toBe(true);
    expect(
      windowsOverlap(a, { valid_from: d('2026-07-01'), valid_to: null }),
    ).toBe(false);
  });
});

describe('businessDayInTimeZone at a version window boundary', () => {
  const v1 = version({ version: 1, valid_to: d('2026-06-30') });
  const v2 = version({ version: 2, valid_from: d('2026-07-01') });
  // 22:30 UTC on 30 June is already 1 July in Vienna (CEST, UTC+2).
  const instant = new Date('2026-06-30T22:30:00.000Z');

  it('selects the version of the site-local day, not the UTC day', () => {
    const vienna = businessDayInTimeZone(instant, 'Europe/Vienna');
    expect(vienna.toISOString()).toBe('2026-07-01T00:00:00.000Z');
    expect(selectPackageVersion([v1, v2], vienna, golf)?.id).toBe('v2');
  });

  it('keeps the earlier version where the local day is still 30 June', () => {
    const utc = businessDayInTimeZone(instant, 'UTC');
    expect(utc.toISOString()).toBe('2026-06-30T00:00:00.000Z');
    expect(selectPackageVersion([v1, v2], utc, golf)?.id).toBe('v1');
  });
});
