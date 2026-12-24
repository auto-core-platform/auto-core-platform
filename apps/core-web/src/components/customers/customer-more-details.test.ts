import { describe, expect, it } from 'vitest'
import { hasMoreDetails } from './customer-more-details'

describe('hasMoreDetails', () => {
  it('is closed for a new customer and for one with only core data and the default country', () => {
    expect(hasMoreDetails(undefined)).toBe(false)
    expect(
      hasMoreDetails({ first_name: 'Ada', email: 'a@example.test', address_country: 'AT', block_level: 'NONE', title: ' ' }),
    ).toBe(false)
  })

  it.each([
    ['payment terms', { payment_terms_days: 14 }],
    ['payment terms of 0 days', { payment_terms_days: 0 }],
    ['payment text', { payment_terms_text: 'netto' }],
    ['another country', { address_country: 'DE' }],
    ['salutation', { salutation: 'MR' as const }],
    ['title', { title: 'Dr.' }],
    ['block', { block_level: 'ALL' as const }],
    ['price group', { labor_price_group_id: 'pg-1' }],
    ['vat id', { vat_id: 'ATU1' }],
  ])('is open for %s', (_label, values) => {
    expect(hasMoreDetails(values)).toBe(true)
  })

  it('ignores payment terms for a member who has no such fields', () => {
    const terms = { payment_terms_days: 30, payment_terms_text: 'netto' }
    expect(hasMoreDetails(terms, { paymentTerms: false })).toBe(false)
    expect(hasMoreDetails({ ...terms, title: 'Dr.' }, { paymentTerms: false })).toBe(true)
  })
})
