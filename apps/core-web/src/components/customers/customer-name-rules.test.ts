import { describe, expect, it } from 'vitest'
import { missingCustomerNameField } from './customer-name-rules'

describe('missingCustomerNameField', () => {
  it('flags the first name, then the last name, of a private customer missing a name (AUT-2372)', () => {
    expect(missingCustomerNameField({ type: 'PRIVATE', first_name: '', last_name: '' })).toBe('first_name')
    expect(missingCustomerNameField({ type: 'PRIVATE', first_name: '  ', last_name: ' ' })).toBe('first_name')
    expect(missingCustomerNameField({ type: 'PRIVATE', first_name: 'Max', last_name: '' })).toBe('last_name')
  })

  it('refuses a private customer with only one name', () => {
    expect(missingCustomerNameField({ type: 'PRIVATE', first_name: '', last_name: 'Muster' })).toBe('first_name')
  })

  it('accepts a private customer with both names', () => {
    expect(missingCustomerNameField({ type: 'PRIVATE', first_name: 'Max', last_name: 'Muster' })).toBeNull()
  })

  it('flags a company without a company name, even with a person name', () => {
    expect(missingCustomerNameField({ type: 'COMPANY', company_name: ' ', first_name: 'Max', last_name: 'Muster' })).toBe('company_name')
  })

  it('accepts a company with a company name', () => {
    expect(missingCustomerNameField({ type: 'COMPANY', company_name: 'Muster GmbH' })).toBeNull()
  })
})
