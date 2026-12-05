import { describe, expect, it } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { canManageCreditNotes, canReadCreditNotes } from './credit-note-quantity'

describe('credit note permissions', () => {
  it.each(['OWNER', 'ADMIN'] as const)('lets %s manage and read credit notes', (role) => {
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
