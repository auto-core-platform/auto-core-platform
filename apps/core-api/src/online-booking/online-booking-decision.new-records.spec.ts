import { describe, expect, it } from 'vitest';
import { ArgumentMetadata } from '@nestjs/common';
import { createGlobalValidationPipe } from '../common/validation.pipe.js';
import { AcceptBookingRequestDto } from './dto/online-booking-requests.dto.js';
import {
  acceptedPlate,
  newCustomerValues,
  requesterWithCorrectedPhone,
} from './online-booking-new-records.js';

const request = {
  customer_name: 'Erika Mustr',
  email_normalized: 'erika@example.com',
  phone: '0660 111111',
  plate: 'w 123 ab',
  plate_normalized: 'W123AB',
};

const body: ArgumentMetadata = {
  type: 'body',
  metatype: AcceptBookingRequestDto,
};
const validate = (value: unknown) =>
  createGlobalValidationPipe().transform(
    value,
    body,
  ) as Promise<AcceptBookingRequestDto>;

describe('accept with corrected values (AUT-3807)', () => {
  it('keeps the requested values without corrections', () => {
    expect(newCustomerValues(request)).toEqual({
      firstName: 'Erika',
      lastName: 'Mustr',
      companyName: 'Erika Mustr',
      email: 'erika@example.com',
      phone: '0660 111111',
    });
    expect(acceptedPlate(request, {})).toEqual({
      plate: 'W 123 AB',
      key: 'W123AB',
      stored: 'W123AB',
    });
  });

  it('takes corrected values and stores none for a cleared phone or email', () => {
    expect(
      newCustomerValues(request, {
        lastName: 'Muster',
        phone: '',
        email: null,
      }),
    ).toMatchObject({
      firstName: 'Erika',
      lastName: 'Muster',
      phone: null,
      email: null,
    });
    expect(
      acceptedPlate(request, { newVehicle: { plate: 'g-99 xy' } }),
    ).toEqual({ plate: 'G-99 XY', key: 'G99XY', stored: 'G99XY' });
  });

  it('compares the corrected number for the callback, but not for an existing customer', () => {
    const newCustomer = { phone: '0660 222222' };
    expect(requesterWithCorrectedPhone(request, { newCustomer }).phone).toBe(
      '0660 222222',
    );
    expect(
      requesterWithCorrectedPhone(request, { newCustomer, customerId: 'c-1' }),
    ).toBe(request);
  });

  it('trims the values and lower-cases the email', async () => {
    const dto = await validate({
      newCustomer: { firstName: ' Erika ', email: ' E@Example.COM ' },
      newVehicle: { plate: ' W 1 AB ' },
    });
    expect(dto.newCustomer).toMatchObject({
      firstName: 'Erika',
      email: 'e@example.com',
    });
    expect(dto.newVehicle?.plate).toBe('W 1 AB');
  });

  it.each([
    [{ newCustomer: { email: 'nope' } }, 'CUSTOMER_VALIDATION_FAILED'],
    [{ newCustomer: { phone: 'abc' } }, 'CUSTOMER_VALIDATION_FAILED'],
    [{ newCustomer: { lastName: 'a\nb' } }, 'CUSTOMER_VALIDATION_FAILED'],
    [{ newVehicle: { plate: '  ' } }, 'VEHICLE_PLATE_INVALID'],
    [{ newVehicle: { plate: 'W 1234567890123456' } }, 'VEHICLE_FIELD_TOO_LONG'],
  ])('refuses %j with %s', async (value, code) => {
    await expect(validate(value)).rejects.toMatchObject({
      response: { code },
    });
  });
});
