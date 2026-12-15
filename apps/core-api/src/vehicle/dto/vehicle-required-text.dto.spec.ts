import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../common/validation.pipe.js';
import { CreateVehicleDto } from './create-vehicle.dto.js';
import { UpdateVehicleDto } from './update-vehicle.dto.js';

const pipe = createGlobalValidationPipe();

async function rejection(metatype: new () => object, body: unknown) {
  try {
    await pipe.transform(body, { type: 'body', metatype });
  } catch (e) {
    return (e as BadRequestException).getResponse() as {
      code: string;
      field_issues: { field: string; code: string }[];
    };
  }
  throw new Error('expected rejection');
}

describe('vehicle make/model required (AUT-2359)', () => {
  it('POST body with blank make and model reports coded field issues', async () => {
    const res = await rejection(CreateVehicleDto, {
      make: '   ',
      model: '   ',
      year: 2020,
    });
    expect(res.code).toBe('VEHICLE_VALIDATION_FAILED');
    expect(res.field_issues).toEqual(
      expect.arrayContaining([
        { field: 'make', code: 'VEHICLE_MAKE_REQUIRED' },
        { field: 'model', code: 'VEHICLE_MODEL_REQUIRED' },
      ]),
    );
  });

  it('PATCH body with blank model reports VEHICLE_MODEL_REQUIRED', async () => {
    const res = await rejection(UpdateVehicleDto, { model: '   ' });
    expect(res.code).toBe('VEHICLE_VALIDATION_FAILED');
    expect(res.field_issues).toEqual([
      { field: 'model', code: 'VEHICLE_MODEL_REQUIRED' },
    ]);
  });

  it('PATCH body with blank make reports VEHICLE_MAKE_REQUIRED', async () => {
    const res = await rejection(UpdateVehicleDto, { make: '  ' });
    expect(res.field_issues).toEqual([
      { field: 'make', code: 'VEHICLE_MAKE_REQUIRED' },
    ]);
  });

  it('accepts a PATCH without make/model and a valid POST', async () => {
    await expect(
      pipe.transform(
        { year: 2021 },
        { type: 'body', metatype: UpdateVehicleDto },
      ),
    ).resolves.toBeDefined();
    await expect(
      pipe.transform(
        { make: ' VW ', model: 'Golf', year: 2020 },
        { type: 'body', metatype: CreateVehicleDto },
      ),
    ).resolves.toMatchObject({ make: 'VW' });
  });
});
