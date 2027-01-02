import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateVehicleOrderDto } from './vehicle-order.dto.js';

const errorsFor = (optionCount: number) =>
  validate(
    plainToInstance(CreateVehicleOrderDto, {
      make: 'VW',
      model: 'Golf',
      options: Array.from({ length: optionCount }, (_, index) => ({
        text: `Option ${index + 1}`,
      })),
    }),
  );

describe('CreateVehicleOrderDto (AUT-4544, case 28)', () => {
  it('accepts 200 options and refuses 201', async () => {
    expect(await errorsFor(200)).toEqual([]);
    const errors = await errorsFor(201);
    expect(errors.map((error) => error.property)).toEqual(['options']);
  });
});
