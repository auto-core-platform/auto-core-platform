import { describe, expect, it, vi } from 'vitest'

import type { Employee } from '@/api/employees'
import deHr from '../../../../../locales/de/hr.json'
import { getEmployeeRowActions } from './employee-row-actions'

const t = ((key: string) => deHr.employees[key.replace('employees.', '') as 'details']) as never
const handlers = () => ({ openDetails: vi.fn(), deactivate: vi.fn(), activate: vi.fn(), remove: vi.fn() })

describe('getEmployeeRowActions', () => {
  it('offers Deaktivieren (no delete) for active employees', () => {
    const h = handlers()
    const actions = getEmployeeRowActions({ id: 'e1', isActive: true } as Employee, t, h)

    expect(actions.map((a) => a.label)).toEqual([deHr.employees.details, deHr.employees.deactivate])
    actions[1].onClick()
    expect(h.deactivate).toHaveBeenCalledWith({ id: 'e1', isActive: true })
  })

  it('offers Aktivieren and Endgültig löschen for inactive employees', () => {
    const h = handlers()
    const actions = getEmployeeRowActions({ id: 'e2', isActive: false } as Employee, t, h)

    expect(actions.map((a) => a.label)).toEqual([
      deHr.employees.details,
      deHr.employees.activate,
      deHr.employees.deletePermanently,
    ])
    actions[1].onClick()
    actions[2].onClick()
    expect(h.activate).toHaveBeenCalled()
    expect(h.remove).toHaveBeenCalled()
  })
})
