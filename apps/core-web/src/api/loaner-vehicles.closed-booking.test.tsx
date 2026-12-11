import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchJsonWithAuth } from './api-error'
import { useCancelLoanerBooking, useNoShowLoanerBooking } from './loaner-vehicles'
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
