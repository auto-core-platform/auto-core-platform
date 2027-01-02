import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { validationExceptionFactory } from '../../common/validation.pipe.js';
import { assertCustomerZipForCountry } from '../customer-address.validation.js';
import { CreateCustomerDto } from './create-customer.dto.js';
import { UpdateCustomerDto } from './update-customer.dto.js';

async function refusal(
  Dto: typeof CreateCustomerDto | typeof UpdateCustomerDto,
  body: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const errors = await validate(plainToInstance(Dto, body));
  if (errors.length === 0) return null;
  return validationExceptionFactory(errors).getResponse() as Record<
    string,
    unknown
  >;
}

describe('customer plausibility (AUT-2672)', () => {
  it.each(['XX', 'ZZ', 'EU', 'Österreich', 'AUT', 'A', '12'])(
    'refuses address_country %j with a field issue',
    async (address_country) => {
      for (const Dto of [CreateCustomerDto, UpdateCustomerDto]) {
        expect(await refusal(Dto, { address_country })).toMatchObject({
          code: 'CUSTOMER_VALIDATION_FAILED',
          field_issues: [{ field: 'address_country', code: 'invalid_country' }],
        });
      }
    },
  );

  it('normalizes a lower-case ISO country', async () => {
    const dto = plainToInstance(CreateCustomerDto, { address_country: 'at' });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.address_country).toBe('AT');
  });

  it.each([
    'first_name',
    'last_name',
    'company_name',
    'address_street',
    'address_city',
    'address_zip',
  ])('refuses a line break in %s', async (field) => {
    expect(
      await refusal(CreateCustomerDto, { [field]: 'Max\nMuster' }),
    ).toMatchObject({
      code: 'CUSTOMER_VALIDATION_FAILED',
      field_issues: [{ field, code: 'invalid_single_line' }],
    });
  });

  it('accepts plain names', async () => {
    expect(
      await refusal(CreateCustomerDto, {
        first_name: 'Max',
        last_name: 'Muster',
        address_country: 'DE',
      }),
    ).toBeNull();
  });
});

describe('assertCustomerZipForCountry (AUT-2672)', () => {
  const issue = {
    field_issues: [{ field: 'address_zip', code: 'invalid_zip' }],
  };

  it.each([
    ['AT', 'ABCD'],
    ['AT', '12345'],
    ['DE', '1234'],
  ])('refuses %s %s', (country, zip) => {
    expect(() => assertCustomerZipForCountry(country, zip)).toThrow(
      BadRequestException,
    );
    expect(() => assertCustomerZipForCountry(country, zip)).toThrow(
      expect.objectContaining({ response: expect.objectContaining(issue) }),
    );
  });

  it.each([
    ['AT', '1010'],
    ['DE', '10115'],
    ['CH', 'anything 1'],
    ['AT', ''],
    ['AT', null],
    [undefined, 'ABCD'],
  ])('accepts %s %s', (country, zip) => {
    expect(() => assertCustomerZipForCountry(country, zip)).not.toThrow();
  });
});
