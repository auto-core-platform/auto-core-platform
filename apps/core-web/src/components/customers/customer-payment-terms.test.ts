import { describe, expect, it } from 'vitest'
import { toPaymentTermsDays, toPaymentTermsText, validatePaymentTermsDays } from './customer-payment-terms'

describe('customer payment terms helpers', () => {
  it.each([
    [-1, 'range'],
    [366, 'range'],
    ['14.5', 'integer'],
    ['abc', 'integer'],
  ])('rejects %s', (value, error) => {
    expect(validatePaymentTermsDays(value)).toBe(error)
  })

  it.each([[''], [null], [undefined], [0], ['0'], [14], [365]])('accepts %s', (value) => {
    expect(validatePaymentTermsDays(value)).toBeNull()
  })

  it('maps blank to null on edit and to undefined on create', () => {
    expect(toPaymentTermsDays('', true)).toBeNull()
    expect(toPaymentTermsDays('', false)).toBeUndefined()
    expect(toPaymentTermsDays('0', true)).toBe(0)
    expect(toPaymentTermsText('  ', true)).toBeNull()
    expect(toPaymentTermsText('  ', false)).toBeUndefined()
    expect(toPaymentTermsText(' Netto 14 ', true)).toBe('Netto 14')
  })
})
