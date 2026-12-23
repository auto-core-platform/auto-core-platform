import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from './client'
import { tyreOutboundKeys } from './tyre-outbound'
import { tyrePrepareKeys } from './tyre-prepare'
import { useSwapTyreSets, useTyreSetAction } from './tyre-storage'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

async function invalidatedBy(action: 'check-out' | 'move') {
  vi.mocked(fetchWithAuth).mockResolvedValue(new Response('{}'))
  const client = new QueryClient()
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const { result } = renderHook(() => useTyreSetAction(), { wrapper })
  await act(() => result.current.mutateAsync({ id: 'set-1', action, body: {} }))
  return invalidate.mock.calls.map(([filters]) => filters?.queryKey)
}

describe('useTyreSetAction (AUT-4162)', () => {
  it('WHEN a set is checked out THEN the assignment and the prepare list are refetched', async () => {
    expect(await invalidatedBy('check-out')).toEqual(expect.arrayContaining([tyreOutboundKeys.all, tyrePrepareKeys.all]))
  })

  it('WHEN a wheel swap is booked THEN the assignment and the prepare list are refetched', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response('{}'))
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const { result } = renderHook(() => useSwapTyreSets(), { wrapper })
    const body = { workshopOrderId: 'order-1', outgoingId: 'set-1', incomingId: 'set-2', locationId: 'rack-1' }
    await act(() => result.current.mutateAsync({ body, idempotencyKey: 'key-1' }))
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(
      expect.arrayContaining([tyreOutboundKeys.all, tyrePrepareKeys.all]),
    )
  })

  it('WHEN a set is only moved THEN the assignment stays cached', async () => {
    expect(await invalidatedBy('move')).not.toContainEqual(tyreOutboundKeys.all)
  })
})
