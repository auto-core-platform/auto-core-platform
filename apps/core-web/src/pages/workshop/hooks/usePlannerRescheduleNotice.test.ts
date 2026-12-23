// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { usePlannerRescheduleNotice } from './usePlannerRescheduleNotice'

const booking = plannerBooking('0010', '08:00', '09:00', {
  customer: { id: 'c1', displayName: 'Susi Sorglos' },
})

describe('usePlannerRescheduleNotice (AUT-2078)', () => {
  it('opens the dialog target once the server accepted a move to another time', () => {
    const performReschedule = vi.fn((_o, _b, _s, _d, onMoved?: () => void) => {
      onMoved?.()
      return Promise.resolve(true)
    })
    const { result } = renderHook(() => usePlannerRescheduleNotice([booking], performReschedule))

    act(() => {
      void result.current.performRescheduleWithNotice('0010', 'bay-2', '2026-08-23T08:00:00.000Z', 3_600_000)
    })

    expect(result.current.target).toEqual({
      orderId: '0010',
      orderNumber: 'WO-2026-0010',
      customerName: 'Susi Sorglos',
    })
    act(() => result.current.close())
    expect(result.current.target).toBeNull()
  })

  it('does not wait for the server: nothing opens before the move succeeded', () => {
    const performReschedule = vi.fn(() => Promise.resolve(true))
    const { result } = renderHook(() => usePlannerRescheduleNotice([booking], performReschedule))

    act(() => {
      void result.current.performRescheduleWithNotice('0010', 'bay-2', '2026-08-23T08:00:00.000Z', 3_600_000)
    })

    expect(result.current.target).toBeNull()
  })

  it('offers nothing when only the bay changes on the same start', () => {
    const performReschedule = vi.fn(() => Promise.resolve(true))
    const { result } = renderHook(() => usePlannerRescheduleNotice([booking], performReschedule))

    act(() => {
      void result.current.performRescheduleWithNotice('0010', 'bay-3', '2026-08-21T08:00:00.000Z', 3_600_000)
    })

    expect(performReschedule).toHaveBeenCalledWith('0010', 'bay-3', '2026-08-21T08:00:00.000Z', 3_600_000, undefined, undefined)
  })
})
