import { BadRequestException } from '@nestjs/common';
import { CustomerType } from '@prisma/client';
import { assertCustomerNamePresent } from './customer-name.validation.js';

function codeOf(fn: () => void): unknown {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).getResponse();
  }
  return null;
}

describe('assertCustomerNamePresent', () => {
  it('refuses a private customer with empty or whitespace-only names', () => {
    expect(
      codeOf(() =>
        assertCustomerNamePresent({
          type: CustomerType.PRIVATE,
          first_name: '',
          last_name: '  ',
        }),
      ),
    ).toMatchObject({ code: 'CUSTOMER_NAME_REQUIRED', field: 'last_name' });
  });

  it('treats a missing type as private', () => {
    expect(
      codeOf(() =>
        assertCustomerNamePresent({ first_name: '', last_name: '' }),
      ),
    ).toMatchObject({ code: 'CUSTOMER_NAME_REQUIRED' });
  });

  it('accepts a private customer with only a last name or only a first name', () => {
    expect(() =>
      assertCustomerNamePresent({ first_name: '', last_name: 'Muster' }),
    ).not.toThrow();
    expect(() =>
      assertCustomerNamePresent({ first_name: 'Max', last_name: ' ' }),
    ).not.toThrow();
  });

  it('refuses a company without a company name even when a person name is set', () => {
    expect(
      codeOf(() =>
        assertCustomerNamePresent({
          type: CustomerType.COMPANY,
          company_name: ' ',
          first_name: 'Max',
          last_name: 'Muster',
        }),
      ),
    ).toMatchObject({ code: 'CUSTOMER_NAME_REQUIRED', field: 'company_name' });
  });

  it('accepts a company with a company name', () => {
    expect(() =>
      assertCustomerNamePresent({
        type: CustomerType.COMPANY,
        company_name: 'Muster GmbH',
        first_name: '',
        last_name: '',
      }),
    ).not.toThrow();
  });
});
