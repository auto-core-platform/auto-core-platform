import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from './client'
import { useInvoices } from './sales'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

const rows = (from: number, count: number) => Array.from({ length: count }, (_, index) => ({ id: `inv-${from + index}` }))

describe('useInvoices reads bounded pages (AUT-2538)', () => {
  beforeEach(() => vi.mocked(fetchWithAuth).mockReset())

  it('WHEN the API answers 100, 100, 30 rows THEN three requests of limit 100 return all 230', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
      const page = Number(new URL(String(url), 'http://localhost').searchParams.get('page'))
      const body = page === 3 ? rows(200, 30) : rows((page - 1) * 100, 100)
      return { ok: true, json: async () => body } as Response
    })
    const { result } = renderHook(() => useInvoices(), { wrapper })
    await waitFor(() => expect(result.current.data).toHaveLength(230))
    const urls = vi.mocked(fetchWithAuth).mock.calls.map(([url]) => String(url))
    expect(urls).toEqual([
      '/api/sales/invoices?limit=100&page=1',
      '/api/sales/invoices?limit=100&page=2',
      '/api/sales/invoices?limit=100&page=3',
    ])
  })

  it('WHEN a new invoice shifts a page THEN a row seen twice is listed once', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
      const page = Number(new URL(String(url), 'http://localhost').searchParams.get('page'))
      const body = page === 1 ? rows(0, 100) : rows(99, 3)
      return { ok: true, json: async () => body } as Response
    })
    const { result } = renderHook(() => useInvoices(), { wrapper })
    await waitFor(() => expect(result.current.data).toHaveLength(102))
  })

  it('WHEN a page request fails THEN the list errors instead of showing a partial list', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue({ ok: false, status: 500 } as Response)
    const { result } = renderHook(() => useInvoices(), { wrapper })
    await waitFor(() => expect(result.current.isError).toBe(true))
  })
})
