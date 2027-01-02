import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../common/index.js';
import { CreateVehicleDto } from './create-vehicle.dto.js';
import { UpdateVehicleDto } from './update-vehicle.dto.js';

describe('Vehicle DTO text trimming (AUT-1745)', () => {
  const pipe = createGlobalValidationPipe();
  const run = (metatype: new () => object, body: Record<string, unknown>) =>
    pipe.transform(body, { type: 'body', metatype });

  const MAKE = { field: 'make', code: 'VEHICLE_MAKE_REQUIRED' };
  const MODEL = { field: 'model', code: 'VEHICLE_MODEL_REQUIRED' };

  const rejection = async (
    metatype: new () => object,
    body: Record<string, unknown>,
  ) => {
    const err = await run(metatype, body).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BadRequestException);
    return (err as BadRequestException).getResponse();
  };

  it.each([
    ['make', { make: '   ', model: 'Golf', year: 2020 }, [MAKE]],
    ['model', { make: 'VW', model: '   ', year: 2020 }, [MODEL]],
    [
      'make and model',
      { make: '   ', model: '   ', year: 2020 },
      [MAKE, MODEL],
    ],
  ])(
    'rejects create with only %s of spaces (AUT-2359 coded)',
    async (_field, body, issues) => {
      expect(await rejection(CreateVehicleDto, body)).toMatchObject({
        code: 'VEHICLE_VALIDATION_FAILED',
        field_issues: issues,
      });
    },
  );

  it.each([
    [{ make: '  ' }, [MAKE]],
    [{ model: ' ' }, [MODEL]],
  ])('rejects update with %o (AUT-2359 coded)', async (body, issues) => {
    expect(await rejection(UpdateVehicleDto, body)).toMatchObject({
      code: 'VEHICLE_VALIDATION_FAILED',
      field_issues: issues,
    });
  });

  it('accepts an update without make and model', async () => {
    const dto = await run(UpdateVehicleDto, { year: 2021 });
    expect(dto).toMatchObject({ year: 2021 });
    expect(dto).toMatchObject({ make: undefined, model: undefined });
  });

  it('trims make and model and stores optional blank fields as null', async () => {
    const dto = (await run(CreateVehicleDto, {
      make: ' VW ',
      model: ' Golf ',
      year: 2020,
      plate: '   ',
      vin: ' ',
      engine_code: '  ',
    })) as CreateVehicleDto;
    expect(dto).toMatchObject({
      make: 'VW',
      model: 'Golf',
      plate: null,
      vin: null,
      engine_code: null,
    });
  });

  it('turns blank optional fields into null on update', async () => {
    const dto = (await run(UpdateVehicleDto, {
      plate: '   ',
    })) as UpdateVehicleDto;
    expect(dto.plate).toBeNull();
  });
});
