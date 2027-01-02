import { describe, expect, it } from 'vitest';
import { exportProfileCountryMismatch } from './accounting-export-profile-country.js';
import { DEFAULT_BMD_AT_PROFILE_CODE } from '../accounting-profile/bmd-profile.codes.js';
import {
  DEFAULT_AT_PROFILE_CODE,
  DEFAULT_DE_PROFILE_CODE,
} from '../accounting-profile/accounting-profile.codes.js';

describe('exportProfileCountryMismatch', () => {
  it('flags a DATEV profile on an AT legal entity', () => {
    expect(exportProfileCountryMismatch(DEFAULT_DE_PROFILE_CODE, 'AT')).toEqual(
      {
        code: 'EXPORT_PROFILE_COUNTRY_MISMATCH',
        message:
          'Export profile DATEV (Germany) does not match the legal entity in Austria. Choose RZL or BMD.',
      },
    );
  });

  it('flags an RZL profile on a DE legal entity', () => {
    expect(
      exportProfileCountryMismatch(DEFAULT_AT_PROFILE_CODE, 'DE')?.message,
    ).toBe(
      'Export profile RZL or BMD (Austria) does not match the legal entity in Germany. Choose DATEV.',
    );
  });

  it('flags a BMD profile on a DE legal entity', () => {
    expect(
      exportProfileCountryMismatch(DEFAULT_BMD_AT_PROFILE_CODE, 'DE')?.code,
    ).toBe('EXPORT_PROFILE_COUNTRY_MISMATCH');
  });

  it.each([
    [DEFAULT_DE_PROFILE_CODE, 'DE'],
    [DEFAULT_AT_PROFILE_CODE, 'AT'],
    [DEFAULT_BMD_AT_PROFILE_CODE, 'AT'],
    [null, 'AT'],
    ['UNKNOWN-PROFILE', 'AT'],
  ])('reports no mismatch for %s on %s', (profileCode, country) => {
    expect(exportProfileCountryMismatch(profileCode, country)).toBeNull();
  });
});
