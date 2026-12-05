import type { Customer } from '@/api/types'

type NameFields = Pick<Partial<Customer>, 'type' | 'first_name' | 'last_name' | 'company_name'>

const filled = (value: string | null | undefined) => (value ?? '').trim().length > 0

/** Which name field to flag: a company needs a company name, a private customer a first or last name. */
export function missingCustomerNameField(values: NameFields): 'company_name' | 'last_name' | null {
  if (values.type === 'COMPANY') return filled(values.company_name) ? null : 'company_name'
  return filled(values.first_name) || filled(values.last_name) ? null : 'last_name'
}

/** The react-hook-form rule that flags `field` with `message` while the name is missing. */
export function nameRule(field: 'company_name' | 'last_name', message: string) {
  return { validate: (_value: unknown, values: NameFields) => missingCustomerNameField(values) !== field || message }
}
