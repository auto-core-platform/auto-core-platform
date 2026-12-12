import { renderHook, act } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import { parseMonthParam, shiftMonth, useLeaveMonth } from './leave-month-url-state'

describe('leave month url state', () => {
  it.each([
    ['2027-07', '2027-07'],
    ['2027-13', null],
    ['2027-7', null],
    ['abc', null],
    [null, null],
  ])('parses %s as %s', (input, expected) => {
    expect(parseMonthParam(input)).toBe(expected)
  })

  it.each([
    ['2027-01', -1, '2026-12'],
    ['2026-12', 1, '2027-01'],
    ['2027-07', 0, '2027-07'],
  ])('shifts %s by %i to %s', (month, offset, expected) => {
    expect(shiftMonth(month, offset)).toBe(expected)
  })

  it('goToMonth jumps to the booked month and ignores invalid values', () => {
    const wrapper = ({ children }: { children: ReactNode }) => createElement(MemoryRouter, { initialEntries: ['/hr/leave'] }, children)
    const { result } = renderHook(() => ({ leave: useLeaveMonth('2026-12'), location: useLocation() }), { wrapper })
    act(() => result.current.leave.goToMonth('2027-01'))
    expect(result.current.leave.month).toBe('2027-01')
    expect(result.current.location.search).toBe('?month=2027-01')
    act(() => result.current.leave.goToMonth('nope'))
    expect(result.current.leave.month).toBe('2027-01')
  })
})
