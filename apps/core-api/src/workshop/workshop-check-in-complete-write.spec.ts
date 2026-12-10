import { UnprocessableEntityException } from '@nestjs/common';
import {
  requireCheckInVehicleValues,
  type FrozenCheckInRow,
} from './workshop-check-in-complete-write.js';

const row = (odometer: number | null, fuel_level: number | null) =>
  ({ odometer, fuel_level }) as FrozenCheckInRow;

describe('requireCheckInVehicleValues', () => {
  it('returns the recorded km and fuel, including a real 0', () => {
    expect(requireCheckInVehicleValues(row(0, 0))).toEqual({
      odometer: 0,
      fuel_level: 0,
    });
  });

  it.each([
    [null, 50],
    [87000, null],
    [null, null],
  ])('refuses a draft without both values (%s, %s)', (odometer, fuel) => {
    expect(() => requireCheckInVehicleValues(row(odometer, fuel))).toThrow(
      UnprocessableEntityException,
    );
  });
});
