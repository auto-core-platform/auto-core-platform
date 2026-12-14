import type { Customer } from '@/api/types'

/** Fields a customer needs before an order (and later the invoice) can be created for them (AUT-2479). */
export type CustomerIdentityField =
  | 'company_name'
  | 'first_name'
  | 'last_name'
  | 'address_street'
  | 'address_zip'
  | 'address_city'

type IdentityValues = Pick<
  Partial<Customer>,
  'type' | 'company_name' | 'first_name' | 'last_name' | 'address_street' | 'address_zip' | 'address_city'
>

const blank = (value: string | null | undefined) => (value ?? '').trim().length === 0

/** Company: Firmenname; private: Vorname and Nachname; everyone: Straße, PLZ, Ort (Land defaults to AT). */
export function missingCustomerIdentity(values: IdentityValues): CustomerIdentityField[] {
  const missing: CustomerIdentityField[] =
    values.type === 'COMPANY'
      ? blank(values.company_name) ? ['company_name'] : []
      : [...(blank(values.first_name) ? (['first_name'] as const) : []), ...(blank(values.last_name) ? (['last_name'] as const) : [])]
  if (blank(values.address_street)) missing.push('address_street')
  if (blank(values.address_zip)) missing.push('address_zip')
  if (blank(values.address_city)) missing.push('address_city')
  return missing
}

export const CUSTOMER_IDENTITY_LABEL_KEY = {
  company_name: 'dialog.companyName',
  first_name: 'dialog.firstName',
  last_name: 'dialog.lastName',
  address_street: 'dialog.street',
  address_zip: 'dialog.zip',
  address_city: 'dialog.city',
} as const satisfies Record<CustomerIdentityField, string>

/** The visible line under a disabled create/save button: which required fields are still missing. */
export function customerBlockedReason(
  missing: CustomerIdentityField[],
  t: (key: (typeof CUSTOMER_IDENTITY_LABEL_KEY)[CustomerIdentityField] | 'dialog.blockedReason', options?: Record<string, unknown>) => string,
): string | undefined {
  if (missing.length === 0) return undefined
  return t('dialog.blockedReason', { fields: missing.map((field) => t(CUSTOMER_IDENTITY_LABEL_KEY[field])).join(', ') })
}

/** A private customer needs both names; a company has no person name. */
export function isPersonNameRequired(type: string | undefined): boolean {
  return type !== 'COMPANY'
}
