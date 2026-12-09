import { describe, expect, it } from 'vitest'
import { formatIban, validateVendorBank, vendorBankErrorsFromIssues } from './vendor-bank'

describe('vendor bank validation', () => {
  it('accepts an empty draft and a valid IBAN with spaces', () => {
    expect(validateVendorBank({ iban: '', bic: '' })).toEqual({})
    expect(validateVendorBank({ iban: 'at61 1904 3002 3457 3201', bic: 'bkauatww' })).toEqual({})
  })

  it('flags a wrong check digit and a malformed BIC with error codes', () => {
    expect(validateVendorBank({ iban: 'AT611904300234573202', bic: '12' })).toEqual({
      iban: 'VENDOR_IBAN_INVALID',
      bic: 'VENDOR_BIC_INVALID',
    })
  })

  it('maps server field issues and ignores unknown fields', () => {
    expect(vendorBankErrorsFromIssues([{ field: 'iban' }, { field: 'name' }])).toEqual({ iban: 'VENDOR_IBAN_INVALID' })
  })

  it('groups an IBAN in blocks of four', () => {
    expect(formatIban('AT611904300234573201')).toBe('AT61 1904 3002 3457 3201')
    expect(formatIban(null)).toBe('')
  })
})
