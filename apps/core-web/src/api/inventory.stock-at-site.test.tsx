import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useInventoryStockAtSite } from './inventory'

const fetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('./client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client')>()),
  fetchWithAuth: (...args: unknown[]) => fetchWithAuth(...args),
}))

const withClient = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

const row = { catalog_item_id: 'part-1', quantity_available: 5, sales_holds: [] }

describe('useInventoryStockAtSite (AUT-4741)', () => {
  beforeEach(() => void fetchWithAuth.mockReset())

  it('WHEN a part is added THEN the known figures stay until the answer, WHEN the site changes THEN they do not', async () => {
    fetchWithAuth.mockResolvedValueOnce(new Response(JSON.stringify([row])))
    const { result, rerender } = renderHook(({ site, ids }) => useInventoryStockAtSite(site, ids), {
      wrapper: withClient(),
      initialProps: { site: 'site-1', ids: ['part-1'] },
    })
    await waitFor(() => expect(result.current.data).toEqual([row]))

    fetchWithAuth.mockReturnValue(new Promise(() => {}))
    rerender({ site: 'site-1', ids: ['part-1', 'part-2'] })
    expect(result.current.data).toEqual([row])
    expect(result.current.isLoading).toBe(false)

    rerender({ site: 'site-2', ids: ['part-1', 'part-2'] })
    expect(result.current.data).toBeUndefined()
    expect(result.current.isLoading).toBe(true)
  })
})
