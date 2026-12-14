import { UnprocessableEntityException } from '@nestjs/common';
import { CustomerType, type Customer } from '@prisma/client';

export const CUSTOMER_IDENTITY_INCOMPLETE_CODE = 'CUSTOMER_IDENTITY_INCOMPLETE';

type OrderIdentityFields = Pick<
  Customer,
  | 'type'
  | 'company_name'
  | 'first_name'
  | 'last_name'
  | 'address_street'
  | 'address_zip'
  | 'address_city'
  | 'address_country'
>;

const blank = (value: string | null | undefined): boolean => !value?.trim();

/**
 * AUT-2479: the customer fields still missing before a workshop order may be created: names (company name for a
 * company, first and last name for a private customer) and Straße, PLZ, Ort, Land. Same set the invoice needs.
 */
export function collectOrderCustomerMissingFields(
  customer: OrderIdentityFields,
): string[] {
  const missing: string[] =
    customer.type === CustomerType.COMPANY
      ? blank(customer.company_name)
        ? ['company_name']
        : []
      : [
          ...(blank(customer.first_name) ? ['first_name'] : []),
          ...(blank(customer.last_name) ? ['last_name'] : []),
        ];
  if (blank(customer.address_street)) missing.push('address_street');
  if (blank(customer.address_zip)) missing.push('address_zip');
  if (blank(customer.address_city)) missing.push('address_city');
  if (blank(customer.address_country)) missing.push('address_country');
  return missing;
}

export function assertCustomerCompleteForOrder(
  customer: OrderIdentityFields,
): void {
  const missingFields = collectOrderCustomerMissingFields(customer);
  if (missingFields.length > 0) {
    throw new UnprocessableEntityException({
      code: CUSTOMER_IDENTITY_INCOMPLETE_CODE,
      message: 'Customer identity is incomplete for a workshop order.',
      missingFields,
    });
  }
}
