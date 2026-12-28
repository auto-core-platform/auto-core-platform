import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bookingRequestKeys, useAcceptBookingRequest, useRejectBookingRequest } from './online-booking'
import { fetchWithAuth } from './client'
import { workshopKeys } from './workshop'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

function setup() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children)
  return { invalidate, ...renderHook(() => useAcceptBookingRequest(), { wrapper }) }
}

describe('useAcceptBookingRequest', () => {
  afterEach(() => vi.resetAllMocks())

  it('refreshes booking requests and all workshop queries (orders, planner, board) after accepting', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ requestId: 'req-1', status: 'ACCEPTED', orderId: 'o-1', orderNumber: 'WO-2026-0010' }),
    } as Response)
    const { result, invalidate } = setup()
    await expect(result.current.mutateAsync({ id: 'req-1' })).resolves.toMatchObject({ orderNumber: 'WO-2026-0010' })
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: workshopKeys.all }))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: bookingRequestKeys.all, predicate: expect.any(Function) })
    // The match previews of decided requests are not refetched (they would answer 404).
    const { predicate } = invalidate.mock.calls.map(([filters]) => filters).find((filters) => filters?.predicate) ?? {}
    const keyed = (queryKey: readonly unknown[]) => ({ queryKey }) as never
    expect(predicate?.(keyed(bookingRequestKeys.match('req-1')))).toBe(false)
    expect(predicate?.(keyed(bookingRequestKeys.all))).toBe(true)
    expect(predicate?.(keyed(bookingRequestKeys.history('')))).toBe(true)
  })

  it('also refreshes workshop queries when the accept fails (the server may have changed the planner)', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue({ ok: false, status: 409, json: async () => ({}) } as Response)
    const { result, invalidate } = setup()
    await expect(result.current.mutateAsync({ id: 'req-1' })).rejects.toBeDefined()
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: workshopKeys.all }))
  })
})

describe('useRejectBookingRequest', () => {
  afterEach(() => vi.resetAllMocks())

  it('refreshes the planner so the freed time disappears from the grid (AUT-3812)', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ requestId: 'req-1', status: 'REJECTED' }),
    } as Response)
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children)
    const { result } = renderHook(() => useRejectBookingRequest(), { wrapper })

    await result.current.mutateAsync({ id: 'req-1', reason: 'OTHER' })

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: workshopKeys.planner() }))
  })
})
