import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from './client'
import { useCancelVehicleSale } from './vehicle-stock'

vi.mock('./client', () => ({
  fetchWithAuth: vi.fn(),
}))

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}

describe('useCancelVehicleSale request', () => {
  it('sends the reason and the decision on the held deposit', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({ id: 'sale-1', status: 'CANCELLED' }),
    } as unknown as Response)
    const { result } = renderHook(() => useCancelVehicleSale(), { wrapper })

    await act(async () => {
      await result.current.mutateAsync({
        id: 'sale-1',
        reason: 'Kunde zurückgetreten',
        reservation_deposit_resolution: 'PAID_BACK',
      })
    })

    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
    const [url, init] = vi.mocked(fetchWithAuth).mock.calls[0]
    expect(url).toBe('/api/vehicle-sales/sale-1/cancel')
    expect(JSON.parse(String(init?.body))).toEqual({
      reason: 'Kunde zurückgetreten',
      reservation_deposit_resolution: 'PAID_BACK',
    })
  })
})
