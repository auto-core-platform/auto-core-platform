import { describe, expect, it } from 'vitest'
import { missingCustomerNameField } from './customer-name-rules'

describe('missingCustomerNameField', () => {
  it('flags the last name of an empty or whitespace-only private customer', () => {
    expect(missingCustomerNameField({ type: 'PRIVATE', first_name: '', last_name: '' })).toBe('last_name')
    expect(missingCustomerNameField({ type: 'PRIVATE', first_name: '  ', last_name: ' ' })).toBe('last_name')
  })

  it('accepts a private customer with only a last name or only a first name', () => {
    expect(missingCustomerNameField({ type: 'PRIVATE', first_name: '', last_name: 'Muster' })).toBeNull()
    expect(missingCustomerNameField({ type: 'PRIVATE', first_name: 'Max', last_name: '' })).toBeNull()
  })

  it('flags a company without a company name, even with a person name', () => {
    expect(missingCustomerNameField({ type: 'COMPANY', company_name: ' ', first_name: 'Max', last_name: 'Muster' })).toBe('company_name')
  })

  it('accepts a company with a company name', () => {
    expect(missingCustomerNameField({ type: 'COMPANY', company_name: 'Muster GmbH' })).toBeNull()
  })
})
