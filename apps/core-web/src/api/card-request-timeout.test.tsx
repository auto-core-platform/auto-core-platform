import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cardRequestSignal } from './card-request-timeout'
import { fetchWithAuth } from './client'
import { useVehicleStockAgeReport } from './vehicle-stock'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

afterEach(() => {
  vi.restoreAllMocks()
})

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
}

describe('cardRequestSignal', () => {
  it('WHEN the card does not opt in THEN the request carries no timeout signal', () => {
    expect(cardRequestSignal(new AbortController().signal)).toBeUndefined()
    expect(cardRequestSignal(new AbortController().signal, { cardTimeout: false })).toBeUndefined()
  })

  it('WHEN a card opts in THEN the signal follows a 10 s timeout and the query cancellation', () => {
    const timeout = new AbortController()
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
    const query = new AbortController()
    const signal = cardRequestSignal(query.signal, { cardTimeout: true })!
    expect(timeoutSpy).toHaveBeenCalledWith(10_000)
    expect(signal.aborted).toBe(false)
    timeout.abort()
    expect(signal.aborted).toBe(true)

    const cancel = new AbortController()
    const cancellable = cardRequestSignal(cancel.signal, { cardTimeout: true })!
    cancel.abort()
    expect(cancellable.aborted).toBe(true)
  })
})

describe('useVehicleStockAgeReport request signal', () => {
  it.each([
    ['report page (no options)', undefined, false],
    ['dashboard card', { cardTimeout: true }, true],
  ])('%s: timeout signal present = %s', async (_name, options, hasSignal) => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response('{}', { status: 200 }))
    const { result } = renderHook(() => useVehicleStockAgeReport({ bucket: 'over_90' }, options), { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    const init = vi.mocked(fetchWithAuth).mock.calls[0][1]
    expect(Boolean(init?.signal)).toBe(hasSignal)
  })
})
