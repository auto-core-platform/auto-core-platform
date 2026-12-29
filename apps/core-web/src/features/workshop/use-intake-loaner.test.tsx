import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { toLocalDateTimeValue } from '@/features/workshop/intake-commitments'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { useIntakeLoaner } from './intake-loaner'

const createBooking = vi.hoisted(() => vi.fn())

vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('@/access/access', () => ({ can: () => true }))
vi.mock('@/api/loaner-vehicles', () => ({
  useCreateLoanerBooking: () => ({ mutateAsync: createBooking, isPending: false }),
  useLoanerAvailability: () => ({ data: { data: [] } }),
}))

const inDays = (days: number) =>
  toLocalDateTimeValue(new Date(Date.now() + days * 86_400_000).toISOString(), DEFAULT_TIME_ZONE)

describe('useIntakeLoaner long period (AUT-4002)', () => {
  it('holds the order until a loan over 14 days is confirmed, then sends the confirmation', async () => {
    const { result } = renderHook(() =>
      useIntakeLoaner({ appointment: '', pickup: '' }, { takesOver: false, order: null }),
    )
    act(() => result.current.setRequested(true))
    act(() => {
      result.current.setVehicleId('loaner-1')
      result.current.change({ from: inDays(1), to: inDays(30) })
    })
    expect(result.current.confirmMissing).toBe(true)

    act(() => result.current.setLongConfirmed(true))
    expect(result.current.confirmMissing).toBe(false)
    await act(async () => {
      await result.current.book('order-1', 'customer-1', 'failed')
    })
    expect(createBooking).toHaveBeenCalledWith(expect.objectContaining({ confirmLongPeriod: true }))
  })
})
