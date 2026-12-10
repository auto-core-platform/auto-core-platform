import { describe, expect, it } from 'vitest'
import { matchesStatusFilter, readEmployeeFilters, withEmployeeFilter } from './employee-list-filters'

describe('employee list filters', () => {
  it('defaults to active employees with no role', () => {
    expect(readEmployeeFilters([])).toEqual({ status: 'active', role: undefined })
  })

  it('reads status and role from the URL filters and ignores unknown values', () => {
    expect(readEmployeeFilters([{ field: 'status', value: 'all' }, { field: 'role', value: 'MECHANIC' }])).toEqual({
      status: 'all',
      role: 'MECHANIC',
    })
    expect(readEmployeeFilters([{ field: 'status', value: 'x' }, { field: 'role', value: 'y' }])).toEqual({
      status: 'active',
      role: undefined,
    })
  })

  it('keeps the default status out of the URL and replaces earlier values', () => {
    expect(withEmployeeFilter([{ id: 'status', value: 'all' }], 'status', 'active')).toEqual([])
    expect(withEmployeeFilter([{ id: 'role', value: 'MECHANIC' }], 'status', 'inactive')).toEqual([
      { id: 'role', value: 'MECHANIC' },
      { id: 'status', value: 'inactive' },
    ])
    expect(withEmployeeFilter([{ id: 'role', value: 'MECHANIC' }], 'role', undefined)).toEqual([])
  })

  it('matches employees by status', () => {
    expect(matchesStatusFilter({ isActive: false }, 'active')).toBe(false)
    expect(matchesStatusFilter({ isActive: false }, 'inactive')).toBe(true)
    expect(matchesStatusFilter({ isActive: false }, 'all')).toBe(true)
  })
})
