import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useMarginRange, validateMarginRange } from './use-margin-range'

describe('validateMarginRange', () => {
  it('accepts an ordered range, including a single day', () => {
    expect(validateMarginRange('2026-01-01', '2026-12-31')).toEqual({})
    expect(validateMarginRange('2026-05-05', '2026-05-05')).toEqual({})
  })
  it('flags "Von" after "Bis"', () => {
    expect(validateMarginRange('2026-12-31', '2026-01-01')).toEqual({ from: 'rangeFromAfterTo' })
  })
  it('flags an empty date on the empty field', () => {
    expect(validateMarginRange('2026-01-01', '')).toEqual({ to: 'rangeEmpty' })
    expect(validateMarginRange('', '2026-01-01')).toEqual({ from: 'rangeEmpty' })
  })
})

describe('useMarginRange', () => {
  it('commits only complete, ordered ranges', () => {
    const commit = vi.fn()
    const { result } = renderHook(() => useMarginRange('2026-01-01', '2026-06-01', commit))
    act(() => result.current.change('from', '2026-12-31'))
    expect(commit).not.toHaveBeenCalled()
    expect(result.current.errors.from).toBe('rangeFromAfterTo')
    act(() => result.current.change('to', ''))
    expect(commit).not.toHaveBeenCalled()
    expect(result.current.errors.to).toBe('rangeEmpty')
    act(() => result.current.change('to', '2027-01-31'))
    expect(commit).toHaveBeenCalledWith({ from: '2026-12-31', to: '2027-01-31', page: 1 })
  })
})
