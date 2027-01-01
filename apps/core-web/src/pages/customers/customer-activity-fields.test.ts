import { describe, expect, it } from 'vitest'
import { auditChangedFieldNames, hasVisibleChange } from './customer-activity-fields'

describe('customer activity audit fields (AUT-2676)', () => {
  it('lists only field names, never values', () => {
    const summary = { action: 'UPDATE', changed_fields: ['phone', 'phone', 'email'], diff: { phone: { before: 'old-secret' } } }
    expect(auditChangedFieldNames(summary)).toEqual(['phone', 'email'])
    expect(JSON.stringify(auditChangedFieldNames(summary))).not.toContain('old-secret')
  })

  it('drops technical columns and unknown names, so a real phone edit reads "Telefon" (AUT-2676)', () => {
    const summary = { action: 'UPDATE', changed_fields: ['phone', 'phone_digits', 'updatedAt', 'search_key', 'phonetic_codes', 'mystery'] }
    expect(auditChangedFieldNames(summary)).toEqual(['phone'])
  })

  it('names a change of the further numbers, not their search key (AUT-4905)', () => {
    const summary = { action: 'UPDATE', changed_fields: ['further_phones', 'further_phone_digits', 'phone_kind'] }
    expect(auditChangedFieldNames(summary)).toEqual(['further_phones', 'phone_kind'])
  })

  it('hides an update card with only technical changes', () => {
    expect(hasVisibleChange({ type: 'audit', summary: { action: 'UPDATE', changed_fields: ['updatedAt', 'search_key'] } })).toBe(false)
  })

  it('hides an update card without a recognisable change', () => {
    expect(hasVisibleChange({ type: 'audit', summary: { action: 'UPDATE', changed_fields: [] } })).toBe(false)
    expect(hasVisibleChange({ type: 'audit', summary: { action: 'UPDATE' } })).toBe(false)
  })

  it('keeps cards with changes, other audit actions and other types', () => {
    expect(hasVisibleChange({ type: 'audit', summary: { action: 'UPDATE', changed_fields: ['phone'] } })).toBe(true)
    expect(hasVisibleChange({ type: 'audit', summary: { action: 'CREATE' } })).toBe(true)
    expect(hasVisibleChange({ type: 'invoice', summary: {} })).toBe(true)
  })
})
