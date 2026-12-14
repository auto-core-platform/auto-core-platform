import type { Customer } from '@/api/types'
import { missingCustomerIdentity, type CustomerIdentityField } from './customer-identity'

type IdentityValuesInput = Parameters<typeof missingCustomerIdentity>[0]

type NameFields = Pick<Partial<Customer>, 'type' | 'first_name' | 'last_name' | 'company_name'>

const filled = (value: string | null | undefined) => (value ?? '').trim().length > 0

/** Which name field to flag: a company needs a company name, a private customer a first or last name. */
export function missingCustomerNameField(values: NameFields): 'company_name' | 'last_name' | null {
  if (values.type === 'COMPANY') return filled(values.company_name) ? null : 'company_name'
  return filled(values.first_name) || filled(values.last_name) ? null : 'last_name'
}

/** The react-hook-form rule that flags `field` while the customer identity (AUT-2479: private needs both names) lacks it. */
export function requiredIdentityRule(field: CustomerIdentityField, message: string) {
  return { validate: (_value: unknown, values: IdentityValuesInput) => !missingCustomerIdentity(values).includes(field) || message }
}
