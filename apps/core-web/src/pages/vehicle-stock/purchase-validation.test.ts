import { describe, expect, it } from 'vitest'
import {
  maxPurchaseYear,
  normalizePurchaseVin,
  purchaseFieldA11y,
  toPurchaseIdentity,
  validatePurchaseIdentity,
} from './purchase-validation'

const valid = { vin: 'WVWZZZ1JZXW000001', make: 'VW', model: 'Golf', year: '2016' }
const now = new Date('2026-12-09T10:00:00Z')

describe('validatePurchaseIdentity', () => {
  it('accepts a valid identity and an untouched empty form', () => {
    expect(validatePurchaseIdentity(valid, now)).toEqual({})
    expect(validatePurchaseIdentity({ vin: '', make: '', model: '', year: '' }, now)).toEqual({})
  })

  it('flags short, whitespace-only and I/O/Q VINs', () => {
    expect(validatePurchaseIdentity({ ...valid, vin: '123' }, now).vin).toBe('vinInvalid')
    expect(validatePurchaseIdentity({ ...valid, vin: '   ' }, now).vin).toBe('vinInvalid')
    expect(validatePurchaseIdentity({ ...valid, vin: 'WVWZZZ1JZXW00000O' }, now).vin).toBe('vinInvalid')
  })

  it('accepts a VIN with spaces or lower case after normalizing', () => {
    expect(normalizePurchaseVin(' wvwzzz1jz xw000001 ')).toBe('WVWZZZ1JZXW000001')
    expect(validatePurchaseIdentity({ ...valid, vin: ' wvwzzz1jzxw000001 ' }, now)).toEqual({})
  })

  it('flags whitespace-only make and model', () => {
    const errors = validatePurchaseIdentity({ ...valid, make: '   ', model: ' ' }, now)
    expect(errors).toEqual({ make: 'makeRequired', model: 'modelRequired' })
  })

  it('allows next year but not later', () => {
    expect(maxPurchaseYear(now)).toBe(2027)
    expect(validatePurchaseIdentity({ ...valid, year: '2027' }, now)).toEqual({})
    expect(validatePurchaseIdentity({ ...valid, year: '2028' }, now).year).toBe('yearTooLate')
    expect(validatePurchaseIdentity({ ...valid, year: '2099' }, now).year).toBe('yearTooLate')
  })
})

describe('toPurchaseIdentity and purchaseFieldA11y', () => {
  it('returns canonical values, or null while a field is blank or invalid', () => {
    expect(toPurchaseIdentity({ ...valid, vin: ' wvwzzz1jzxw000001 ', make: ' VW ' })).toEqual({
      vin: 'WVWZZZ1JZXW000001',
      make: 'VW',
      model: 'Golf',
    })
    expect(toPurchaseIdentity({ ...valid, vin: '123' })).toBeNull()
    expect(toPurchaseIdentity({ ...valid, make: '  ' })).toBeNull()
    expect(toPurchaseIdentity({ ...valid, year: '2099' })).toBeNull()
  })

  it('links an invalid field to its error element', () => {
    expect(purchaseFieldA11y({ vin: 'vinInvalid' }, 'vin')).toEqual({
      'aria-invalid': true,
      'aria-describedby': 'purchase-vin-invalid',
    })
    expect(purchaseFieldA11y({}, 'vin')).toEqual({ 'aria-invalid': false, 'aria-describedby': undefined })
  })
})
