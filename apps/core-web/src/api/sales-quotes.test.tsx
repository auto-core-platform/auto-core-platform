import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useIsSalesQuoteStepRunning, useSalesQuoteStep } from './sales-quotes'

const fetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('./client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client')>()),
  fetchWithAuth: (...args: unknown[]) => fetchWithAuth(...args),
}))

const withClient = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

describe('quote step (AUT-4741)', () => {
  beforeEach(() => void fetchWithAuth.mockReset())

  it('WHEN one place starts a step THEN every other place knows that it runs', async () => {
    let answer = (_response: Response) => {}
    fetchWithAuth.mockReturnValue(new Promise<Response>((resolve) => (answer = resolve)))
    const wrapper = withClient()
    const bar = renderHook(() => useSalesQuoteStep(), { wrapper })
    const header = renderHook(() => useIsSalesQuoteStepRunning(), { wrapper })
    expect(header.result.current).toBe(false)

    act(() => bar.result.current.mutate({ id: 'so-1', step: 'reject' }))
    await waitFor(() => expect(header.result.current).toBe(true))
    await act(async () => answer(new Response('{}')))
    await waitFor(() => expect(header.result.current).toBe(false))
  })
})
