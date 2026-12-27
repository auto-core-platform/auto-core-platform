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
  'parts_discount_percent',
  'labor_price_group_id',
  'parts_price_group_id',
  'is_warranty_payer',
  'block_level',
  'block_reason',
] as const satisfies readonly (keyof Customer)[]

const hasText = (value: string | null | undefined) => (value ?? '').trim().length > 0

/** True when an existing customer already has a value in the section, so editing shows it without an extra click. */
export function hasMoreDetails(
  customer: Partial<Customer> | undefined,
  companyCountry: string,
  { paymentTerms = true } = {},
): boolean {
  if (!customer) return false
  const country = customer.address_country
  // Without the permission the section shows no payment-terms fields (AUT-2827).
  const shown = paymentTerms ? MORE_DETAILS_FIELDS : MORE_DETAILS_FIELDS.filter((name) => !name.startsWith('payment_terms_') && name !== 'parts_discount_percent')
  return (
    shown.some((name) => {
      if (name === 'address_country') return hasText(country) && country !== companyCountry
      if (name === 'is_warranty_payer') return customer.is_warranty_payer === true
      if (name === 'block_level') return !!customer.block_level && customer.block_level !== 'NONE'
      if (name === 'payment_terms_days' || name === 'labor_price_group_id' || name === 'parts_price_group_id') return customer[name] != null
      return hasText(customer[name] as string | null | undefined)
    })
  )
}
