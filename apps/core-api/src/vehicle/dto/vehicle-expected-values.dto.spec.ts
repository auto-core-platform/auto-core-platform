import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { VehicleExpectedValuesDto } from './vehicle-expected-values.dto.js';

const failedFields = async (values: object) =>
  (await validate(plainToInstance(VehicleExpectedValuesDto, values))).map(
    (error) => error.property,
  );

describe('VehicleExpectedValuesDto (AUT-3634)', () => {
  it('accepts a stored first registration as date or timestamp, and no value', async () => {
    for (const value of ['2019-05-01', '2019-05-01T00:00:00.000Z', null]) {
      expect(
        await failedFields({ first_registration_date: value }),
      ).toEqual([]);
    }
  });

  it('refuses a malformed first registration, which the query could not read', async () => {
    for (const value of ['', 'yesterday', '2019-13-40']) {
      expect(await failedFields({ first_registration_date: value })).toEqual([
        'first_registration_date',
      ]);
    }
  });

  it('takes the annual flag as a boolean, never null', async () => {
    expect(await failedFields({ pickerl_annual: false })).toEqual([]);
    expect(await failedFields({ pickerl_annual: null })).toEqual([
      'pickerl_annual',
    ]);
  });
});
