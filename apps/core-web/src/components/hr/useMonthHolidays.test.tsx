import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { useMonthHolidays } from './useMonthHolidays'

const mocks = vi.hoisted(() => ({ useAccess: vi.fn(), useWorkshopHolidays: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: mocks.useAccess }))
vi.mock('@/api/workshop', () => ({ useWorkshopHolidays: mocks.useWorkshopHolidays }))

const range = { from: '2026-12-01', to: '2026-12-31' }

describe('useMonthHolidays', () => {
  beforeEach(() => {
    mocks.useWorkshopHolidays.mockReset()
    mocks.useWorkshopHolidays.mockReturnValue({ data: { data: [{ name: 'Christtag' }] } })
  })

  it('enables the holiday query for a role that may read holidays', () => {
    mocks.useAccess.mockReturnValue(accessForRole('ADMIN'))
    const { result } = renderHook(() => useMonthHolidays(range))

    expect(mocks.useWorkshopHolidays).toHaveBeenCalledWith(range.from, range.to, { enabled: true })
    expect(result.current).toEqual([{ name: 'Christtag' }])
  })

  it('disables the holiday query for a role without holiday read access', () => {
    mocks.useAccess.mockReturnValue(accessForRole('TECH'))
    renderHook(() => useMonthHolidays(range))

    expect(mocks.useWorkshopHolidays).toHaveBeenCalledWith(range.from, range.to, { enabled: false })
  })
})
