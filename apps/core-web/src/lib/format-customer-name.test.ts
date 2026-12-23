import { describe, expect, it } from 'vitest'
import { getCustomerDisplayName } from '@/pages/customers/customer-detail-model'
import { formatCustomerName } from './format-customer-name'

describe('formatCustomerName', () => {
  it('formats the same customer identically from REST and board DTO shapes', () => {
    const rest = { type: 'PRIVATE', first_name: 'Max', last_name: 'Muster' }
    const board = { type: 'PRIVATE', firstName: 'Max', lastName: 'Muster' }
    expect(formatCustomerName(rest)).toBe('Max Muster')
    expect(formatCustomerName(board)).toBe(formatCustomerName(rest))
  })

  it('uses the company name for business customers in both shapes', () => {
    expect(formatCustomerName({ type: 'COMPANY', company_name: 'Muster GmbH', first_name: 'Max', last_name: 'Muster' })).toBe('Muster GmbH')
    expect(formatCustomerName({ type: 'COMPANY', companyName: 'Muster GmbH', firstName: 'Max', lastName: 'Muster' })).toBe('Muster GmbH')
  })

  it('falls back to the person name when a business customer has no company name', () => {
    expect(formatCustomerName({ type: 'COMPANY', company_name: null, first_name: 'Max', last_name: 'Muster' })).toBe('Max Muster')
  })

  it('shows the company name instead of a blank when there is no contact person (AUT-2994)', () => {
    expect(formatCustomerName({ company_name: 'Muster KG', first_name: '', last_name: '' })).toBe('Muster KG')
    expect(formatCustomerName({ companyName: 'Muster KG', firstName: '', lastName: '' })).toBe('Muster KG')
  })

  it('trims missing parts and returns an empty string without a customer', () => {
    expect(formatCustomerName({ type: 'PRIVATE', first_name: null, last_name: 'Muster' })).toBe('Muster')
    expect(formatCustomerName(null)).toBe('')
    expect(formatCustomerName(undefined)).toBe('')
  })

  it('keeps the customer detail display name identical for company customer without company name', () => {
    const noCompany = { type: 'COMPANY' as const, company_name: null, first_name: 'Max', last_name: 'Muster' }
    expect(getCustomerDisplayName(noCompany)).toBe(formatCustomerName(noCompany))
    expect(getCustomerDisplayName(noCompany)).toBe('Max Muster')
  })
})
