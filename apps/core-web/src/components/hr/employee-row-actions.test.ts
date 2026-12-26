import { describe, expect, it, vi } from 'vitest'

import type { Employee } from '@/api/employees'
import deHr from '../../../../../locales/de/hr.json'
import { getEmployeeRowActions } from './employee-row-actions'

const t = ((key: string) => deHr.employees[key.replace('employees.', '') as 'details']) as never
const handlers = (canUpdate = true, canDelete = true) => ({ canOpen: true, canUpdate, canDelete, openDetails: vi.fn(), deactivate: vi.fn(), activate: vi.fn(), remove: vi.fn() })

describe('getEmployeeRowActions', () => {
  it.each([
    [true, [deHr.employees.details, deHr.employees.deactivate], { 1: 'deactivate' }],
    [
      false,
      [deHr.employees.details, deHr.employees.activate, deHr.employees.deletePermanently],
      { 1: 'activate', 2: 'remove' },
    ],
  ] as const)('isActive=%s offers the expected actions', (isActive, labels, calls) => {
    const h = handlers()
    const row = { id: 'e1', isActive } as Employee
    const actions = getEmployeeRowActions(row, t, h)

    expect(actions.map((a) => a.label)).toEqual(labels)
    for (const [index, handler] of Object.entries(calls)) {
      actions[Number(index)].onClick()
      expect(h[handler as keyof typeof h]).toHaveBeenCalledWith(row)
    }
  })
  it('offers only Details without update and delete permission', () => {
    const none = handlers(false, false)
    expect(getEmployeeRowActions({ id: 'e1', isActive: true } as Employee, t, none).map((a) => a.label)).toEqual([
      deHr.employees.details,
    ])
    expect(getEmployeeRowActions({ id: 'e2', isActive: false } as Employee, t, none).map((a) => a.label)).toEqual([
      deHr.employees.details,
    ])
  })

  it('offers nothing without any right: a colleague has no detail to open (AUT-3057)', () => {
    const none = { ...handlers(false, false), canOpen: false }
    expect(getEmployeeRowActions({ id: 'e1', isActive: true } as Employee, t, none)).toEqual([])
    expect(getEmployeeRowActions({ id: 'e2', isActive: false } as Employee, t, none)).toEqual([])
  })

  it('offers Aktivieren but no delete with update only', () => {
    const labels = getEmployeeRowActions({ id: 'e2', isActive: false } as Employee, t, handlers(true, false)).map(
      (a) => a.label,
    )
    expect(labels).toEqual([deHr.employees.details, deHr.employees.activate])
  })
})
