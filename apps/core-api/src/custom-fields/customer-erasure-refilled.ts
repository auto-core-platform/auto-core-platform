import { readFurtherPhones } from '../customer/customer-phones.js';
import { asPlainRecord } from './custom-fields.validation.js';

/** AUT-4698: the personal columns an erasure empties; a value in one of them means the record was filled again. */
const EMPTIED_FIELDS = [
  'company_name',
  'email',
  'phone',
  'phone_kind',
  'phone_note',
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
  'legacy_restricted_reason',
] as const;

/** AUT-4292: the personal columns of the e-invoice recipient rows. */
const RECIPIENT_FIELDS = [
  'electronic_address',
  'electronic_address_scheme',
  'buyer_reference',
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
  phone_kind: true,
  phone_note: true,
  further_phones: true,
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
  legacy_restricted_reason: true,
  field_history: true,
  eInvoiceRequirements: {
    select: {
      electronic_address: true,
      electronic_address_scheme: true,
      buyer_reference: true,
    },
  },
} as const;

type ErasableCustomer = {
  [K in (typeof EMPTIED_FIELDS)[number]]?: string | null;
} & {
  first_name?: string | null;
  last_name?: string | null;
  custom_fields?: unknown;
  further_phones?: unknown;
  field_history?: unknown;
  eInvoiceRequirements?: Array<{
    [K in (typeof RECIPIENT_FIELDS)[number]]?: string | null;
  }>;
};

/** Old names, e-mails, phones and addresses; an empty list holds none. */
function hasHistory(history: unknown): boolean {
  return Array.isArray(history) ? history.length > 0 : Boolean(history);
}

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
  if (readFurtherPhones(customer.further_phones).length > 0) {
    fields.push('further_phones');
  }
  if (hasHistory(customer.field_history)) {
    fields.push('field_history');
  }
  for (const field of RECIPIENT_FIELDS) {
    if (customer.eInvoiceRequirements?.some((row) => row[field])) {
      fields.push(`e_invoice_recipient.${field}`);
    }
  }
  return fields;
}
