import type { Customer } from '@/api/types'

type NameFields = Pick<Partial<Customer>, 'type' | 'first_name' | 'last_name' | 'company_name'>
export type CustomerNameField = 'company_name' | 'first_name' | 'last_name'

const filled = (value: string | null | undefined) => (value ?? '').trim().length > 0

/** One rule everywhere: a company needs a company name, a private customer a first AND a last name. */
export function missingCustomerNameFields(values: NameFields): CustomerNameField[] {
  if (values.type === 'COMPANY') return filled(values.company_name) ? [] : ['company_name']
  const missing: CustomerNameField[] = []
  if (!filled(values.first_name)) missing.push('first_name')
  if (!filled(values.last_name)) missing.push('last_name')
  return missing
}

/** The react-hook-form rule that flags `field` with `message` while that name is missing. */
export function nameRule(field: CustomerNameField, message: string) {
  return { validate: (_value: unknown, values: NameFields) => !missingCustomerNameFields(values).includes(field) || message }
}
