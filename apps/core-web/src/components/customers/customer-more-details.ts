import type { Customer } from '@/api/types'

/** Fields of the collapsed "more details" section; an error on one of them opens it. */
export const MORE_DETAILS_FIELDS = [
  'salutation',
  'title',
  'title_suffix',
  'letter_salutation',
  'vat_id',
  'address_country',
  'payment_terms_days',
  'payment_terms_text',
  'labor_price_group_id',
  'block_level',
  'block_reason',
] as const satisfies readonly (keyof Customer)[]

const DEFAULT_COUNTRY = 'AT'

const hasText = (value: string | null | undefined) => (value ?? '').trim().length > 0

/** True when an existing customer or a reopened draft already has a value in the section, so editing shows it without an extra click. */
export function hasMoreDetails(customer: Partial<Customer> | undefined): boolean {
  if (!customer) return false
  const country = customer.address_country
  return (
    MORE_DETAILS_FIELDS.some((name) => {
      if (name === 'address_country') return hasText(country) && country !== DEFAULT_COUNTRY
      if (name === 'block_level') return !!customer.block_level && customer.block_level !== 'NONE'
      if (name === 'payment_terms_days' || name === 'labor_price_group_id') return customer[name] != null
      return hasText(customer[name] as string | null | undefined)
    })
  )
}

/** Open by default for an existing customer, or for a reopened draft (`initialValues`) with values in the section. */
export const moreDetailsOpenByDefault = (customer?: Partial<Customer>, initialValues?: Partial<Customer>): boolean =>
  hasMoreDetails(customer ?? initialValues)
