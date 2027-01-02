import { describe, expect, it } from 'vitest';
import { createGlobalValidationPipe } from '../../common/validation.pipe.js';
import { CreateRegistrationIntakeOrderDto } from './create-registration-intake-order.dto.js';

describe('CreateRegistrationIntakeOrderDto (AUT-4624)', () => {
  it('WHEN another payer is chosen on the registration tab THEN the request is accepted', async () => {
    const body = {
      odometer: 12000,
      fuelLevel: 40,
      billToCustomerId: '0b9f6f0e-2d7a-4c1e-9d55-3f2b8a1c4e10',
    };
    await expect(
      createGlobalValidationPipe().transform(body, {
        type: 'body',
        metatype: CreateRegistrationIntakeOrderDto,
      }),
    ).resolves.toMatchObject(body);
  });

  it('WHEN the due §57a is ticked on the registration tab THEN the request is accepted (AUT-3922)', async () => {
    const body = {
      odometer: 12000,
      fuelLevel: 40,
      createPickerlTask: true,
      pickerlWithIntake: true,
    };
    await expect(
      createGlobalValidationPipe().transform(body, {
        type: 'body',
        metatype: CreateRegistrationIntakeOrderDto,
      }),
    ).resolves.toMatchObject(body);
  });
});
