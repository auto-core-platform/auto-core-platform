import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cardRequestInit } from './card-request-timeout'
import { fetchWithAuth } from './client'
import { useVehicleStockAgeReport } from './vehicle-stock'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

afterEach(() => {
  vi.restoreAllMocks()
})

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
}

describe('cardRequestInit', () => {
  it('WHEN the card does not opt in THEN the default read timeout applies', () => {
    expect(cardRequestInit(new AbortController().signal).timeoutMs).toBeUndefined()
    expect(cardRequestInit(new AbortController().signal, { cardTimeout: false }).timeoutMs).toBeUndefined()
  })

  it('WHEN a card opts in THEN it asks for a 10 s timeout and keeps the query cancellation signal', () => {
    const query = new AbortController()
    const init = cardRequestInit(query.signal, { cardTimeout: true })
    expect(init.timeoutMs).toBe(10_000)
    expect(init.signal).toBe(query.signal)
  })
})

describe('useVehicleStockAgeReport request timeout', () => {
  it.each([
    ['report page (no options)', undefined, undefined],
    ['dashboard card', { cardTimeout: true }, 10_000],
  ])('%s: timeoutMs = %s', async (_name, options, timeoutMs) => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response('{}', { status: 200 }))
    const { result } = renderHook(() => useVehicleStockAgeReport({ bucket: 'over_90' }, options), { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(vi.mocked(fetchWithAuth).mock.calls[0][1]?.timeoutMs).toBe(timeoutMs)
  })
})
