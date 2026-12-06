import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../common/index.js';
import { CreateVehicleDto } from './create-vehicle.dto.js';
import { UpdateVehicleDto } from './update-vehicle.dto.js';

describe('Vehicle DTO text trimming (AUT-1745)', () => {
  const pipe = createGlobalValidationPipe();
  const run = (metatype: new () => object, body: Record<string, unknown>) =>
    pipe.transform(body, { type: 'body', metatype });

  it.each([
    ['make', { make: '   ', model: 'Golf', year: 2020 }],
    ['model', { make: 'VW', model: '   ', year: 2020 }],
  ])('rejects create with only %s of spaces', async (_field, body) => {
    await expect(run(CreateVehicleDto, body)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it.each([{ make: '  ' }, { model: ' ' }])(
    'rejects update with %o',
    async (body) => {
      await expect(run(UpdateVehicleDto, body)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    },
  );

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
