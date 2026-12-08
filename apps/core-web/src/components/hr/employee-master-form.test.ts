import { describe, expect, it } from 'vitest'

import type { Employee } from '@/api/employees'
import { buildMasterPatch, isSortOrderValid, toMasterFormState } from './employee-master-form'

const employee = {
  id: 'e1',
  name: 'Ada',
  role: 'MECHANIC',
  isActive: true,
  sortOrder: 1,
  motherLanguageCode: null,
  hiredOn: '2024-03-01',
} as Employee

describe('employee-master-form', () => {
  it('returns an empty patch when nothing changed', () => {
    expect(buildMasterPatch(employee, toMasterFormState(employee))).toEqual({})
  })

  it('contains only changed fields and maps cleared values to null', () => {
    const form = { ...toMasterFormState(employee), role: 'PARTS_CLERK' as const, hiredOn: '', sortOrder: '4' }
    expect(buildMasterPatch(employee, form)).toEqual({ role: 'PARTS_CLERK', hiredOn: null, sortOrder: 4 })
  })

  it('maps the default language back to null and a code to itself', () => {
    const withLang = { ...employee, motherLanguageCode: 'en-US' }
    const cleared = { ...toMasterFormState(withLang), motherLanguageCode: '__DEFAULT__' }
    expect(buildMasterPatch(withLang, cleared)).toEqual({ motherLanguageCode: null })
    const chosen = { ...toMasterFormState(employee), motherLanguageCode: 'de-DE' }
    expect(buildMasterPatch(employee, chosen)).toEqual({ motherLanguageCode: 'de-DE' })
  })

  it('validates the sort order', () => {
    expect(isSortOrderValid('0')).toBe(true)
    expect(isSortOrderValid('')).toBe(false)
    expect(isSortOrderValid('-1')).toBe(false)
    expect(isSortOrderValid('1.5')).toBe(false)
  })
})
