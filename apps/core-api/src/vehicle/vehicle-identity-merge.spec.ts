import { describe, expect, it } from 'vitest';
import {
  mergeVehicleIdentity,
  type VehicleIdentityValues,
} from './vehicle-identity-merge.js';

const makeKey = (make: string) =>
  make.trim().toUpperCase() === 'VW' ? 'VOLKSWAGEN' : make.trim().toUpperCase();

const car: VehicleIdentityValues = {
  make: 'VW',
  model: 'Golf',
  year: 2015,
  engine_code: '  ',
  fuel_type: null,
  power_kw: 0,
  hsn: '0603',
  tsn: 'BGU',
};

describe('mergeVehicleIdentity (AUT-4745)', () => {
  it('fills blank and zero fields and ignores spelling differences', () => {
    expect(
      mergeVehicleIdentity(
        car,
        {
          make: 'Volkswagen',
          model: 'golf ',
          year: 2015,
          engine_code: 'CRLB',
          fuel_type: 'DIESEL',
          power_kw: 110,
        },
        makeKey,
      ),
    ).toEqual({
      fill: { engine_code: 'CRLB', fuel_type: 'DIESEL', power_kw: 110 },
      differences: [],
    });
  });

  it('keeps a field the provider does not return or returns empty', () => {
    expect(
      mergeVehicleIdentity(car, { make: '', model: '', tsn: ' ' }, makeKey),
    ).toEqual({ fill: {}, differences: [] });
  });

  it('reports a different HSN instead of writing it', () => {
    expect(
      mergeVehicleIdentity(
        car,
        { make: 'VW', model: 'Golf', hsn: '9999' },
        makeKey,
      ).differences,
    ).toEqual([{ field: 'hsn', current: '0603', suggested: '9999' }]);
  });
});
