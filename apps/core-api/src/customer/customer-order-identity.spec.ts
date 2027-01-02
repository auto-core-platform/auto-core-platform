import { describe, expect, it } from 'vitest';
import { UnprocessableEntityException } from '@nestjs/common';
import { CustomerType } from '@prisma/client';
import {
  assertCustomerCompleteForOrder,
  collectOrderCustomerMissingFields,
} from './customer-order-identity.js';

const complete = {
  type: CustomerType.PRIVATE,
  company_name: null,
  first_name: 'Max',
  last_name: 'Muster',
  address_street: 'Hauptstraße 1',
  address_zip: '1010',
  address_city: 'Wien',
  address_country: 'AT',
};

describe('customer identity for a workshop order (AUT-2479)', () => {
  it('accepts a complete private and a complete company customer', () => {
    expect(collectOrderCustomerMissingFields(complete)).toEqual([]);
    expect(
      collectOrderCustomerMissingFields({
        ...complete,
        type: CustomerType.COMPANY,
        company_name: 'Muster GmbH',
        first_name: '',
        last_name: '',
      }),
    ).toEqual([]);
  });

  it.each([
    ['no street', { address_street: null }, ['address_street']],
    ['a blank zip', { address_zip: '  ' }, ['address_zip']],
    ['no city', { address_city: '' }, ['address_city']],
    ['only a first name', { last_name: '' }, ['last_name']],
    ['only a last name', { first_name: ' ' }, ['first_name']],
    [
      'a company without company name',
      { type: CustomerType.COMPANY, company_name: ' ' },
      ['company_name'],
    ],
  ])('lists the missing field for %s', (_label, patch, missing) => {
    expect(
      collectOrderCustomerMissingFields({ ...complete, ...patch }),
    ).toEqual(missing);
  });

  it('treats a blank or missing country as AT, not as a missing field', () => {
    expect(
      collectOrderCustomerMissingFields({ ...complete, address_country: '' }),
    ).toEqual([]);
    expect(
      collectOrderCustomerMissingFields({ ...complete, address_country: null }),
    ).toEqual([]);
  });

  it('rejects with a stable code and the missing field keys', () => {
    try {
      assertCustomerCompleteForOrder({ ...complete, address_street: null });
      throw new Error('expected a rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(
        (error as UnprocessableEntityException).getResponse(),
      ).toMatchObject({
        code: 'CUSTOMER_IDENTITY_INCOMPLETE',
        missingFields: ['address_street'],
      });
    }
  });
});
