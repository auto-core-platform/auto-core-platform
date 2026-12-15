import { describe, expect, it } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { canManageCreditNotes, canReadCreditNotes, validateCreditQuantity } from './credit-note-quantity'

describe('credit note permissions', () => {
  it.each(['OWNER', 'ADMIN', 'ACCOUNTING'] as const)('lets %s manage and read credit notes', (role) => {
    expect(canManageCreditNotes(accessForRole(role))).toBe(true)
    expect(canReadCreditNotes(accessForRole(role))).toBe(true)
  })

  it('lets SALES read but not manage credit notes', () => {
    expect(canManageCreditNotes(accessForRole('SALES'))).toBe(false)
    expect(canReadCreditNotes(accessForRole('SALES'))).toBe(true)
  })

  it.each(['TECH', 'DEMO'] as const)('gives %s no credit note access', (role) => {
    expect(canManageCreditNotes(accessForRole(role))).toBe(false)
    expect(canReadCreditNotes(accessForRole(role))).toBe(false)
  })

  it('allows nothing for a member without a role or a loaded answer', () => {
    for (const access of [accessForRole(null), undefined, null]) {
      expect(canManageCreditNotes(access)).toBe(false)
      expect(canReadCreditNotes(access)).toBe(false)
    }
  })
})

describe('validateCreditQuantity (AUT-1338)', () => {
  it('WHEN the quantity exceeds the remaining THEN the message shows it in de-AT, not as "1.000"', () => {
    expect(validateCreditQuantity('2', '1.000')).toEqual({
      key: 'creditNotes.validation.exceedsRemaining',
      params: { remaining: '1' },
    })
    expect(validateCreditQuantity('1', '0.750')).toEqual({
      key: 'creditNotes.validation.exceedsRemaining',
      params: { remaining: '0,75' },
    })
  })
})

describe('credit note quantity with decimal comma (AUT-2500)', () => {
  it.each(['0,5', '1,25'])('accepts %s without an error', (value) => {
    expect(validateCreditQuantity(value, '10')).toBeNull()
  })
})
