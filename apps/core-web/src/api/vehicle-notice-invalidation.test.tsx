import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from './client'
import { vehicleNoticeKeys } from './vehicle-notices'
import { useCancelWorkshopOrder, useDeleteWorkshopTask } from './workshop'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

describe('notice queries after an order releases its planned notices (AUT-3659)', () => {
  const queryClient = new QueryClient()
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )

  beforeEach(() => {
    invalidate.mockClear()
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify({ id: 'o-1' }), { status: 200 }))
  })

  it('cancelling an order invalidates the notice queries', async () => {
    const { result } = renderHook(() => useCancelWorkshopOrder(), { wrapper })
    await result.current.mutateAsync({ id: 'o-1', reason: 'DUPLICATE' })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: vehicleNoticeKeys.all })
  })

  it('deleting a task invalidates the notice queries', async () => {
    const { result } = renderHook(() => useDeleteWorkshopTask(), { wrapper })
    await result.current.mutateAsync({ orderId: 'o-1', taskId: 't-1' })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: vehicleNoticeKeys.all })
  })

  it('a refused cancel leaves the notice queries alone', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response('{}', { status: 409 }))
    const { result } = renderHook(() => useCancelWorkshopOrder(), { wrapper })
    await expect(result.current.mutateAsync({ id: 'o-1', reason: 'DUPLICATE' })).rejects.toThrow()
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: vehicleNoticeKeys.all })
  })
})
