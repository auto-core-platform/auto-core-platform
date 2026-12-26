import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { useShowLeavePeriod } from './useShowLeavePeriod'

describe('useShowLeavePeriod', () => {
  it('opens the month of the date and counts a repeated request again', () => {
    const goToMonth = vi.fn()
    const { result } = renderHook(() => useShowLeavePeriod(goToMonth))
    act(() => result.current.showPeriod('2026-12-28'))
    act(() => result.current.showPeriod('2026-12-28'))
    expect(goToMonth).toHaveBeenCalledWith('2026-12')
    expect(result.current.focus).toEqual({ date: '2026-12-28', request: 2 })
  })
})
