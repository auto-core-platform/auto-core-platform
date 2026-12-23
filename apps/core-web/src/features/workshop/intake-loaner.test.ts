import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { intakeLoanerWindow, useIntakeLoaner } from './intake-loaner'

const loaners = vi.hoisted(() => ({ loading: false, available: (_to: string) => true as boolean, book: vi.fn() }))

vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('@/access/access', () => ({ can: () => true }))
vi.mock('@/api/loaner-vehicles', () => ({
  useLoanerAvailability: (_from: string, to: string) => ({
    isLoading: loaners.loading,
    data: loaners.loading ? undefined : { data: [{ vehicle: { id: 'l1' }, available: loaners.available(to) }] },
  }),
  useCreateLoanerBooking: () => ({ mutateAsync: loaners.book, isPending: false }),
}))

describe('intakeLoanerWindow', () => {
  const now = new Date(2030, 4, 10, 9, 0)
  const endOf = (day: number) => new Date(2030, 4, day, 23, 59).toISOString()

  it('ends today without a promised pickup', () => {
    expect(intakeLoanerWindow(now)).toEqual({ from: now.toISOString(), to: endOf(10) })
  })

  it('covers the day of a later promised pickup (AUT-3910)', () => {
    expect(intakeLoanerWindow(now, new Date(2030, 4, 12, 16, 0).toISOString()).to).toBe(endOf(12))
  })

  it('ignores a pickup in the past', () => {
    expect(intakeLoanerWindow(now, new Date(2030, 4, 8, 16, 0).toISOString()).to).toBe(endOf(10))
  })
})

describe('useIntakeLoaner after a moved pickup (AUT-3910)', () => {
  const later = '2099-05-12T16:00'
  const pickLoaner = () => {
    const view = renderHook(({ pickup }) => useIntakeLoaner(pickup), { initialProps: { pickup: '' } })
    act(() => view.result.current.setRequested(true))
    act(() => view.result.current.setVehicleId('l1'))
    return view
  }

  beforeEach(() => {
    loaners.loading = false
    loaners.available = () => true
    loaners.book.mockReset().mockResolvedValue({})
  })

  it('books the picked car while the window lists it as free', async () => {
    const view = pickLoaner()
    view.rerender({ pickup: later })

    await act(() => view.result.current.book('order-1', 'cus-1', 'failed'))

    expect(loaners.book).toHaveBeenCalledWith(expect.objectContaining({ loanerVehicleId: 'l1' }))
  })

  it('drops the pick and sends no booking when the car is occupied in the new window', async () => {
    loaners.available = (to) => !to.startsWith('2099')
    const view = pickLoaner()
    expect(view.result.current.vehicleId).toBe('l1')

    view.rerender({ pickup: later })
    expect(view.result.current.vehicleId).toBeNull()
    await act(() => view.result.current.book('order-1', 'cus-1', 'failed'))

    expect(loaners.book).not.toHaveBeenCalled()
  })

  it('reports checking while the new window is still loading', () => {
    const view = pickLoaner()
    expect(view.result.current.checking).toBe(false)

    loaners.loading = true
    view.rerender({ pickup: later })

    expect(view.result.current.checking).toBe(true)
  })
})
