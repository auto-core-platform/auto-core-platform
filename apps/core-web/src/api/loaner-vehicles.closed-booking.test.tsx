import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchJsonWithAuth } from './api-error'
import { useExtendLoanerBooking } from './loaner-booking-extend'
import {
  useCancelLoanerBooking,
  useHandOverLoanerBooking,
  useNoShowLoanerBooking,
  useReturnLoanerBooking,
} from './loaner-vehicles'
import { workshopKeys } from './workshop'

vi.mock('./api-error', async () => ({
  ...(await vi.importActual<typeof import('./api-error')>('./api-error')),
  fetchJsonWithAuth: vi.fn(),
}))

describe('closing a loaner booking (cancel, no-show)', () => {
  beforeEach(() => {
    vi.mocked(fetchJsonWithAuth).mockResolvedValue({ id: 'booking-1', status: 'CANCELLED' })
  })

  // Catches Cmd+K and the order notice leaving the order's loaner notice and badge stale after the booking closed.
  it.each([
    ['cancel', useCancelLoanerBooking],
    ['no-show', useNoShowLoanerBooking],
  ])('%s re-reads the work orders so their loaner summary is current', async (_name, useHook) => {
    const queryClient = new QueryClient()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useHook(), { wrapper })

    await act(async () => {
      await result.current.mutateAsync('booking-1')
    })

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: workshopKeys.all }))
  })
})

describe('changing a loaner booking (hand-over, return, extend)', () => {
  beforeEach(() => {
    vi.mocked(fetchJsonWithAuth).mockResolvedValue({ id: 'booking-1', status: 'HANDED_OVER' })
  })

  // Catches the order header badge staying on "Reserviert" after "Übergabe speichern" until a reload (AUT-2524).
  it.each([
    ['hand-over', useHandOverLoanerBooking, { id: 'booking-1', data: {} }],
    ['return', useReturnLoanerBooking, { id: 'booking-1', data: {} }],
    ['extend', useExtendLoanerBooking, { id: 'booking-1', data: { plannedTo: '2030-01-01T10:00:00.000Z' } }],
  ])('%s re-reads the work orders so the header badge is current', async (_name, useHook, variables) => {
    const queryClient = new QueryClient()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useHook(), { wrapper })

    await act(async () => {
      await (result.current.mutateAsync as (v: unknown) => Promise<unknown>)(variables)
    })

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: workshopKeys.all }))
  })
})
