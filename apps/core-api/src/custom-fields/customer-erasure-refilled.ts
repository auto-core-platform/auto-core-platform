import { asPlainRecord } from './custom-fields.validation.js';

/** AUT-4698: the personal columns an erasure empties; a value in one of them means the record was filled again. */
const EMPTIED_FIELDS = [
  'company_name',
  'email',
  'phone',
  'vat_id',
  'address_street',
  'address_zip',
  'address_city',
  'salutation',
  'title',
  'title_suffix',
  'letter_salutation',
  'block_reason',
  'payment_terms_text',
] as const;

export const ERASED_FIRST_NAME = 'Anonymisiert';
export const ERASED_LAST_NAME = 'Kunde';

export const REFILLED_CUSTOMER_SELECT = {
  first_name: true,
  last_name: true,
  custom_fields: true,
  company_name: true,
  email: true,
  phone: true,
  vat_id: true,
  address_street: true,
  address_zip: true,
  address_city: true,
  salutation: true,
  title: true,
  title_suffix: true,
  letter_salutation: true,
  block_reason: true,
  payment_terms_text: true,
} as const;

type ErasableCustomer = {
  [K in (typeof EMPTIED_FIELDS)[number]]?: string | null;
} & {
  first_name?: string | null;
  last_name?: string | null;
  custom_fields?: unknown;
};

/** Names of the fields that hold data although the record was erased; never their values. */
export function refilledCustomerFields(customer: ErasableCustomer): string[] {
  const fields: string[] = EMPTIED_FIELDS.filter((field) => customer[field]);
  if (customer.first_name && customer.first_name !== ERASED_FIRST_NAME) {
    fields.push('first_name');
  }
  if (customer.last_name && customer.last_name !== ERASED_LAST_NAME) {
    fields.push('last_name');
  }
  if (Object.keys(asPlainRecord(customer.custom_fields)).length > 0) {
    fields.push('custom_fields');
  }
  return fields;
}
