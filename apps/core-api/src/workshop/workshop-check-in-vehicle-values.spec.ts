import { describe, expect, it } from 'vitest';
import { checkInVehicleValuePatch } from './workshop-check-in-vehicle-values.js';

describe('AUT-3912: checkInVehicleValuePatch', () => {
  it('clears the number when "not readable" is ticked', () => {
    expect(
      checkInVehicleValuePatch({
        expected_revision: 1,
        odometer_unreadable: true,
        fuel_level_unreadable: true,
      }),
    ).toEqual({
      odometer: null,
      odometer_unreadable: true,
      fuel_level: null,
      fuel_level_unreadable: true,
    });
  });

  it('lets a sent number win over the tick', () => {
    expect(
      checkInVehicleValuePatch({
        expected_revision: 1,
        odometer: 5,
        odometer_unreadable: true,
      }),
    ).toEqual({ odometer: 5, odometer_unreadable: false });
  });

  it('unticking keeps the stored number untouched', () => {
    expect(
      checkInVehicleValuePatch({
        expected_revision: 1,
        fuel_level_unreadable: false,
      }),
    ).toEqual({ fuel_level_unreadable: false });
  });
});
