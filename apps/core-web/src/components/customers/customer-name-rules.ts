import type { Customer } from '@/api/types'
import { missingCustomerIdentity, type CustomerIdentityField } from './customer-identity'

type IdentityValuesInput = Parameters<typeof missingCustomerIdentity>[0]

type NameFields = Pick<Partial<Customer>, 'type' | 'first_name' | 'last_name' | 'company_name'>

/** Which name field to flag (AUT-2372): a company needs a company name, a private customer both first and last name. */
export function missingCustomerNameField(values: NameFields): 'company_name' | 'first_name' | 'last_name' | null {
  const [missing] = missingCustomerIdentity({ ...values, address_street: 'x', address_zip: 'x', address_city: 'x' })
  return (missing as 'company_name' | 'first_name' | 'last_name' | undefined) ?? null
}

/** The react-hook-form rule that flags `field` while the customer identity (AUT-2479: private needs both names) lacks it. */
export function requiredIdentityRule(field: CustomerIdentityField, message: string) {
  return { validate: (_value: unknown, values: IdentityValuesInput) => !missingCustomerIdentity(values).includes(field) || message }
}
