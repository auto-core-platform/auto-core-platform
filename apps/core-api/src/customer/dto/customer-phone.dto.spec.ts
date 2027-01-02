import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { validationExceptionFactory } from '../../common/validation.pipe.js';
import { CreateCustomerDto } from './create-customer.dto.js';
import { UpdateCustomerDto } from './update-customer.dto.js';

const CREATE_BASE = { last_name: 'Muster' };

async function refusal(
  Dto: typeof CreateCustomerDto | typeof UpdateCustomerDto,
  body: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const errors = await validate(plainToInstance(Dto, body));
  if (errors.length === 0) return null;
  const exception = validationExceptionFactory(errors);
  expect(exception).toBeInstanceOf(BadRequestException);
  return exception.getResponse() as Record<string, unknown>;
}

describe('customer phone validation (AUT-2470)', () => {
  it.each([
    ['abc', CreateCustomerDto],
    ['abc', UpdateCustomerDto],
    ['12345', CreateCustomerDto],
    ['12345', UpdateCustomerDto],
    ['0316 123456 x', CreateCustomerDto],
    ['0316+123456', UpdateCustomerDto],
  ])('answers CUSTOMER_VALIDATION_FAILED with a phone issue for %s', async (phone, Dto) => {
    const body = Dto === CreateCustomerDto ? { ...CREATE_BASE, phone } : { phone };
    expect(await refusal(Dto, body)).toMatchObject({
      code: 'CUSTOMER_VALIDATION_FAILED',
      field_issues: [{ field: 'phone', code: 'invalid_phone' }],
    });
  });

  it.each(['+43 664 1234567', '0316 123456', ''])('accepts %j', async (phone) => {
    expect(await refusal(CreateCustomerDto, { ...CREATE_BASE, phone })).toBeNull();
    expect(await refusal(UpdateCustomerDto, { phone })).toBeNull();
  });
});
