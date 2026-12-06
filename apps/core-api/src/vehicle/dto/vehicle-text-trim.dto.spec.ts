import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../common/index.js';
import { CreateVehicleDto } from './create-vehicle.dto.js';
import { UpdateVehicleDto } from './update-vehicle.dto.js';

describe('Vehicle DTO text trimming (AUT-1745)', () => {
  const pipe = createGlobalValidationPipe();
  const run = (metatype: new () => object, body: Record<string, unknown>) =>
    pipe.transform(body, { type: 'body', metatype });

  it('rejects create with make and model of only spaces', async () => {
    await expect(
      run(CreateVehicleDto, { make: '   ', model: '   ', year: 2020 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects update with make or model of only spaces', async () => {
    await expect(run(UpdateVehicleDto, { make: '  ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(run(UpdateVehicleDto, { model: ' ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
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
