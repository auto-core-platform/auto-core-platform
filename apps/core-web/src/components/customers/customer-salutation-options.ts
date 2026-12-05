import type { Customer } from '@/api/types'

export type CustomerSalutationValue = NonNullable<Customer['salutation']>

export const SALUTATION_OPTION_KEYS = {
  MR: 'salutation.options.MR',
  MS: 'salutation.options.MS',
  NEUTRAL: 'salutation.options.NEUTRAL',
  COMPANY: 'salutation.options.COMPANY',
} as const satisfies Record<CustomerSalutationValue, string>

export const CUSTOMER_SALUTATION_VALUES: readonly CustomerSalutationValue[] = ['MR', 'MS', 'NEUTRAL']

/** Radix Select cannot hold an empty value, so "no salutation" gets its own item value. */
export const NO_SALUTATION = '__none__'

export function toSalutationSelectValue(value?: CustomerSalutationValue | null): string {
  // A stored COMPANY salutation (e.g. from an import) is not offered for people, so it reads as none.
  return value && value !== 'COMPANY' ? value : NO_SALUTATION
}

export function fromSalutationSelectValue(value: string): CustomerSalutationValue | null {
  return CUSTOMER_SALUTATION_VALUES.find((option) => option === value) ?? null
}
