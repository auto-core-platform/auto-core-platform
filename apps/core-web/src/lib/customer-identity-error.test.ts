import { describe, expect, it } from 'vitest'
import { getMissingCustomerFields, missingCustomerFieldLabels } from './customer-identity-error'

const incomplete = (missingFields: unknown, code = 'CUSTOMER_IDENTITY_INCOMPLETE') => ({
  response: { status: 422, data: { statusCode: 422, code, message: 'x', missingFields } },
})

describe('getMissingCustomerFields (AUT-2461)', () => {
  it('returns the known missing fields of a customer-incomplete answer', () => {
    expect(getMissingCustomerFields(incomplete(['address_street', 'address_zip', 'unknown_key', 3]))).toEqual([
      'address_street',
      'address_zip',
    ])
    expect(getMissingCustomerFields(incomplete(['address_city'], 'ESTIMATE_CUSTOMER_INCOMPLETE'))).toEqual(['address_city'])
  })

  it('ignores other codes, missing lists and non-errors', () => {
    expect(getMissingCustomerFields(incomplete(['address_street'], 'HTTP_CONFLICT'))).toEqual([])
    expect(getMissingCustomerFields(incomplete(undefined))).toEqual([])
    expect(getMissingCustomerFields(new Error('boom'))).toEqual([])
  })

  it('labels with the localized names, never the raw key', () => {
    const labels: Record<string, string> = {
      'customers:dialog.street': 'Straße',
      'customers:dialog.zip': 'PLZ',
    }
    const text = missingCustomerFieldLabels(['address_street', 'address_zip'], (key) => labels[key])
    expect(text).toBe('Straße, PLZ')
    expect(text).not.toContain('address_')
  })
})
