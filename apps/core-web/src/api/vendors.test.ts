import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from './client'
import { useVendor } from './vendors'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return createElement(QueryClientProvider, { client }, children)
}

const respond = (status: number, body: unknown = {}) =>
  vi.mocked(fetchWithAuth).mockResolvedValue({ ok: status < 400, status, json: async () => body } as Response)

describe('useVendor (AUT-1838)', () => {
  it.each([404, 400])('WHEN the API answers %i THEN the vendor resolves to null, not an error', async (status) => {
    respond(status)
    const { result } = renderHook(() => useVendor('unknown'), { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toBeUndefined()
  })

  it('WHEN the API answers 500 THEN the query errors', async () => {
    respond(500)
    const { result } = renderHook(() => useVendor('v-1'), { wrapper })
    await waitFor(() => expect(result.current.isError).toBe(true))
  })

  it('WHEN the vendor exists THEN it is returned', async () => {
    respond(200, { id: 'v-1' })
    const { result } = renderHook(() => useVendor('v-1'), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual({ id: 'v-1' }))
  })
})
