import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '../client'
import { usePickWorkshopParts } from './picking'

vi.mock('../client', () => ({ fetchWithAuth: vi.fn() }))

const booking = (quantity: number) => ({
  orderId: 'order-1',
  payload: { destinationLocationId: 'tote-1', items: [{ workshopTaskLineItemId: 'line-1', quantity }] },
})

const answer = () => new Response(JSON.stringify({}), { status: 201 })

function renderPick() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderHook(() => usePickWorkshopParts(), { wrapper }).result
}

const sentKeys = () =>
  vi.mocked(fetchWithAuth).mock.calls.map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))

describe('usePickWorkshopParts idempotency key', () => {
  beforeEach(() => {
    vi.mocked(fetchWithAuth).mockReset()
  })

  it('sends the same key again after a lost answer and a new one for another quantity', async () => {
    vi.mocked(fetchWithAuth).mockRejectedValue(new TypeError('Failed to fetch'))
    const result = renderPick()

    for (const quantity of [1, 1, 2, 1]) {
      await act(() => result.current.mutateAsync(booking(quantity)).catch(() => undefined))
    }

    const [first, retry, other, back] = sentKeys()
    expect(first).toBeTruthy()
    expect(retry).toBe(first)
    expect(other).not.toBe(first)
    expect(back).toBe(first)
  })

  it('uses a new key for the same quantity after a successful booking', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => answer())
    const result = renderPick()

    await act(() => result.current.mutateAsync(booking(1)))
    await act(() => result.current.mutateAsync(booking(1)))

    const [first, second] = sentKeys()
    expect(second).not.toBe(first)
  })
})
