import { describe, expect, it } from 'vitest'
import { missingCustomerNameFields } from './customer-name-rules'

describe('missingCustomerNameFields', () => {
  it('flags both names of an empty or whitespace-only private customer', () => {
    expect(missingCustomerNameFields({ type: 'PRIVATE', first_name: '', last_name: '' })).toEqual(['first_name', 'last_name'])
    expect(missingCustomerNameFields({ type: 'PRIVATE', first_name: '  ', last_name: ' ' })).toEqual(['first_name', 'last_name'])
  })

  it('flags the missing one when a private customer has only a first or only a last name', () => {
    expect(missingCustomerNameFields({ type: 'PRIVATE', first_name: '', last_name: 'Muster' })).toEqual(['first_name'])
    expect(missingCustomerNameFields({ type: 'PRIVATE', first_name: 'Max', last_name: '' })).toEqual(['last_name'])
  })

  it('accepts a private customer with both names', () => {
    expect(missingCustomerNameFields({ type: 'PRIVATE', first_name: 'Max', last_name: 'Muster' })).toEqual([])
  })

  it('flags a company without a company name, even with a person name', () => {
    expect(missingCustomerNameFields({ type: 'COMPANY', company_name: ' ', first_name: 'Max', last_name: 'Muster' })).toEqual(['company_name'])
  })

  it('accepts a company with a company name', () => {
    expect(missingCustomerNameFields({ type: 'COMPANY', company_name: 'Muster GmbH' })).toEqual([])
  })
})
