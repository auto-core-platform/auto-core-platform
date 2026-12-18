import { CustomerType, type Customer, type Prisma } from '@prisma/client';
import { assertCustomerZipForCountry } from './customer-address.validation.js';
import { confirmationAfterEmailWrite } from './customer-contact-email.js';
import type {
  CustomerCreateFields,
  CustomerProposalFields,
} from './customer-propose.payload.js';
import type { CustomerProposeAddress } from './customer-propose.schema.js';
import {
  assertCustomerFullNameOnUpdate,
  assertCustomerFullNamePresent,
} from './customer-name.validation.js';
import {
  assertCustomerVatIdFormat,
  normalizeCustomerVatId,
} from './customer-vat-id.validation.js';
import { withPhoneDigits } from './customer-phone.util.js';

const ADDRESS_COLUMN_BY_KEY = {
  street: 'address_street',
  zip: 'address_zip',
  city: 'address_city',
  country: 'address_country',
} as const;

type AddressColumn =
  (typeof ADDRESS_COLUMN_BY_KEY)[keyof typeof ADDRESS_COLUMN_BY_KEY];

function addressColumn(key: string): AddressColumn {
  return ADDRESS_COLUMN_BY_KEY[key as keyof typeof ADDRESS_COLUMN_BY_KEY];
}

/** The submitted fields whose value differs from the stored one. */
export function changedFields(
  customer: Customer,
  submitted: CustomerProposalFields,
): CustomerProposalFields {
  const changed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(submitted)) {
    if (value === undefined) {
      continue;
    }
    if (key === 'address') {
      const address = changedAddress(customer, value as CustomerProposeAddress);
      if (address) {
        changed.address = address;
      }
      continue;
    }
    if (storedValue(customer, key) !== value) {
      changed[key] = value;
    }
  }
  return changed;
}

function changedAddress(
  customer: Customer,
  address: CustomerProposeAddress,
): CustomerProposeAddress | null {
  const changed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(address)) {
    if (value === undefined) {
      continue;
    }
    if (customer[addressColumn(key)] !== value) {
      changed[key] = value;
    }
  }
  return Object.keys(changed).length > 0 ? changed : null;
}

/** The stored values of the fields a proposal changes. */
export function currentFields(
  customer: Customer,
  changes: CustomerProposalFields,
): CustomerProposalFields {
  const current: Record<string, unknown> = {};
  for (const key of Object.keys(changes)) {
    if (key === 'address') {
      const address = changes.address as CustomerProposeAddress;
      const currentAddress: Record<string, unknown> = {};
      for (const addressKey of Object.keys(address)) {
        currentAddress[addressKey] = customer[addressColumn(addressKey)];
      }
      current.address = currentAddress;
      continue;
    }
    current[key] = storedValue(customer, key);
  }
  return current;
}

function storedValue(customer: Customer, key: string): unknown {
  if (key === 'customer_type') {
    return customer.type;
  }
  return (customer as unknown as Record<string, unknown>)[key];
}

/**
 * The REST write rules (name and UID format) for the fields of a proposal.
 * `customer` is null for a create. Runs when the proposal is created and again
 * when it is executed, because the customer can change in between.
 */
export function assertCustomerProposalFieldsValid(
  customer: Customer | null,
  fields: CustomerProposalFields,
): void {
  if (customer === null) {
    assertCustomerFullNamePresent({
      type: fields.customer_type as CustomerType | undefined,
      company_name: fields.company_name,
      first_name: fields.first_name,
      last_name: fields.last_name,
    });
    assertCustomerVatIdFormat(fields.address?.country, fields.vat_id);
    assertCustomerZipForCountry(fields.address?.country, fields.address?.zip);
    return;
  }
  assertCustomerFullNameOnUpdate(customer, {
    type: fields.customer_type as CustomerType | undefined,
    company_name: fields.company_name,
    first_name: fields.first_name,
    last_name: fields.last_name,
  });
  const turnsPrivate =
    fields.customer_type === 'PRIVATE' && customer.type === 'COMPANY';
  if (
    !turnsPrivate &&
    (fields.vat_id !== undefined || fields.address?.country !== undefined)
  ) {
    assertCustomerVatIdFormat(
      fields.address?.country ?? customer.address_country,
      fields.vat_id ?? customer.vat_id,
    );
  }
  if (
    fields.address?.zip !== undefined ||
    fields.address?.country !== undefined
  ) {
    assertCustomerZipForCountry(
      fields.address?.country ?? customer.address_country,
      fields.address?.zip ?? customer.address_zip,
      fields.address?.country !== undefined,
    );
  }
}

/** Warning code of a create proposal without a complete address: the order needs it, the customer does not (AUT-2711). */
export const CUSTOMER_ADDRESS_NEEDED_FOR_ORDER_WARNING =
  'ADDRESS_NEEDED_FOR_ORDER: street, zip and city are needed before an order can be created for this customer';

const hasText = (value: string | null | undefined): boolean =>
  (value ?? '').trim().length > 0;

/** A missing address is a warning, never a refusal: it is only a prerequisite of the order. */
export function customerProposalWarnings(
  fields: CustomerProposalFields,
): string[] {
  const address = fields.address;
  return hasText(address?.street) &&
    hasText(address?.zip) &&
    hasText(address?.city)
    ? []
    : [CUSTOMER_ADDRESS_NEEDED_FOR_ORDER_WARNING];
}

/** The customer row a create proposal writes. */
export function toCustomerCreateData(
  fields: CustomerCreateFields,
  tenantId: string,
): Prisma.CustomerUncheckedCreateInput {
  assertCustomerProposalFieldsValid(null, fields);
  const data: Prisma.CustomerUncheckedCreateInput = {
    tenant_id: tenantId,
    type: fields.customer_type as CustomerType,
    first_name: fields.first_name,
    last_name: fields.last_name,
  };
  assignOptional(data, 'company_name', fields.company_name);
  assignOptional(data, 'email', fields.email?.toLowerCase());
  assignOptional(data, 'phone', fields.phone);
  assignOptional(data, 'vat_id', normalizeCustomerVatId(fields.vat_id));
  assignOptional(data, 'preferred_language', fields.preferred_language);
  assignAddress(data, fields.address);
  return withPhoneDigits(data);
}

/**
 * The customer row an update proposal writes. A changed e-mail address
 * withdraws the advisor confirmation of that address (ADR-0025 §8).
 */
export function toCustomerUpdateData(
  customer: Customer,
  changes: CustomerProposalFields,
): Prisma.CustomerUncheckedUpdateInput {
  assertCustomerProposalFieldsValid(customer, changes);
  const data: Prisma.CustomerUncheckedUpdateInput = {};
  if (changes.customer_type !== undefined) {
    data.type = changes.customer_type as CustomerType;
  }
  assignOptional(data, 'first_name', changes.first_name);
  assignOptional(data, 'last_name', changes.last_name);
  assignOptional(data, 'company_name', changes.company_name);
  const email = changes.email?.toLowerCase();
  assignOptional(data, 'email', email);
  assignOptional(data, 'phone', changes.phone);
  assignOptional(data, 'vat_id', normalizeCustomerVatId(changes.vat_id));
  assignOptional(data, 'preferred_language', changes.preferred_language);
  if (changes.default_bill_to_customer_id !== undefined) {
    data.default_bill_to_customer_id = changes.default_bill_to_customer_id;
  }
  if (changes.address) {
    assignAddress(data, changes.address);
  }
  // AUT-2672: turning a company private wins over any company data sent with it, as on REST.
  if (
    changes.customer_type === CustomerType.PRIVATE &&
    customer.type === CustomerType.COMPANY
  ) {
    data.company_name = null;
    data.vat_id = null;
  }
  if (confirmationAfterEmailWrite(customer.email, { email }) === false) {
    data.contact_email_ok = false;
  }
  return withPhoneDigits(data);
}

function assignOptional(
  data: Record<string, unknown>,
  key: string,
  value: string | null | undefined,
): void {
  if (value !== undefined && value !== null) {
    data[key] = value;
  }
}

function assignAddress(
  data: Record<string, unknown>,
  address: CustomerProposeAddress | undefined,
): void {
  if (!address) {
    return;
  }
  for (const [key, value] of Object.entries(address)) {
    if (value === undefined) {
      continue;
    }
    data[addressColumn(key)] = value;
  }
}
