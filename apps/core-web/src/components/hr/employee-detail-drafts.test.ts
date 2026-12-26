import { describe, expect, it } from 'vitest'

import type { Employee } from '@/api/employees'
import {
  buildMasterPatch,
  isAccountOnlyPatch,
  isLeaveDraftDirty,
  isMasterDraftDirty,
  isSortOrderValid,
  masterDraftFromEmployee,
} from './employee-detail-drafts'

const employee: Employee = {
  id: 'emp-1',
  name: 'Lukas Hofer',
  role: 'MECHANIC',
  plannable: true,
  isActive: true,
  sortOrder: 0,
  motherLanguageCode: null,
  hiredOn: '2024-03-01',
  userId: null,
  annualLeaveMinutes: 12000,
  carryoverMinutes: 60,
  leaveBalanceYear: 2025,
  remainingLeaveMinutes: 12060,
  entitledLeaveMinutes: 12060,
  averageWorkdayMinutes: 480,
  leaveCountry: 'AT',
  leaveEntitlementMonths: 12,
  leaveRaiseMinutes: null,
  createdAt: '2024-03-01T00:00:00.000Z',
  updatedAt: '2024-03-01T00:00:00.000Z',
}

describe('master data draft', () => {
  it('is clean when nothing changed and sends an empty patch', () => {
    const draft = masterDraftFromEmployee(employee)
    expect(isMasterDraftDirty(draft, employee)).toBe(false)
    expect(buildMasterPatch(draft, employee)).toEqual({})
  })

  it('sends only the changed fields, trimming the name and mapping blanks to null', () => {
    const draft = {
      ...masterDraftFromEmployee(employee),
      name: '  Lukas H.  ',
      role: 'PARTS_CLERK' as const,
      plannable: false, // the form follows the new role's default
      hiredOn: '',
      motherLanguageCode: 'pl-PL',
      userId: 'user-1',
    }
    expect(buildMasterPatch(draft, employee)).toEqual({
      name: 'Lukas H.',
      role: 'PARTS_CLERK',
      hiredOn: null,
      motherLanguageCode: 'pl-PL',
      userId: 'user-1',
    })
    expect(isMasterDraftDirty(draft, employee)).toBe(true)
  })
})

describe('leave draft', () => {
  it('is clean for the saved carryover and an empty allowance', () => {
    expect(isLeaveDraftDirty('', '0.1', employee, 480)).toBe(false)
  })

  it('is dirty for a typed allowance or a changed carryover', () => {
    expect(isLeaveDraftDirty('25', '0.1', employee, 480)).toBe(true)
    expect(isLeaveDraftDirty('', '1', employee, 480)).toBe(true)
  })

  it('treats an emptied carryover as unchanged', () => {
    expect(isLeaveDraftDirty('', '  ', employee, 480)).toBe(false)
  })
})

describe('isAccountOnlyPatch', () => {
  it('is true only for a patch that changes just the account', () => {
    expect(isAccountOnlyPatch({ userId: 'u-1' })).toBe(true)
    expect(isAccountOnlyPatch({ userId: null })).toBe(true)
    expect(isAccountOnlyPatch({ userId: 'u-1', role: 'PARTS_CLERK' })).toBe(false)
    expect(isAccountOnlyPatch({ role: 'PARTS_CLERK' })).toBe(false)
  })
})

describe('status and sort order in the master draft', () => {
  it('sends only isActive and sortOrder when they changed', () => {
    const draft = { ...masterDraftFromEmployee(employee), isActive: false, sortOrder: ' 4 ' }
    expect(buildMasterPatch(draft, employee)).toEqual({ isActive: false, sortOrder: 4 })
  })

  it.each([
    ['0', true],
    ['12', true],
    ['', false],
    ['-1', false],
    ['1.5', false],
  ])('sort order %j is valid: %s', (value, valid) => {
    expect(isSortOrderValid(value)).toBe(valid)
  })
})
