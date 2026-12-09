import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useInventoryHistory } from './inventory'

const fetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('./client', async (importOriginal) => ({ ...(await importOriginal<typeof import('./client')>()), fetchWithAuth }))

const tx = (id: string) => ({ id, quantity: '1', type: 'PURCHASE_RECEIPT', createdAt: '2026-01-01T00:00:00.000Z' })
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const page = (ids: string[], nextCursor: string | null) => ({
  data: ids.map(tx),
  meta: { nextCursor, hasNextPage: nextCursor !== null, limit: 20 },
})

function renderHistory(movementId?: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return renderHook(() => useInventoryHistory('item-1', movementId), { wrapper })
}

describe('useInventoryHistory (AUT-1454)', () => {
  beforeEach(() => fetchWithAuth.mockReset())

  it('loads the next page with the cursor and dedupes a deep-linked booking', async () => {
    fetchWithAuth
      .mockResolvedValueOnce(json(page(['a', 'old'], 'c1')))
      .mockResolvedValueOnce(json(page(['old', 'z'], null)))
    const { result } = renderHistory('old')
    await waitFor(() => expect(result.current.data?.map((row) => row.id)).toEqual(['a', 'old']))
    expect(fetchWithAuth.mock.calls[0][0]).toBe('/api/inventory/item-1/history?movement=old')
    expect(result.current.hasNextPage).toBe(true)

    await result.current.fetchNextPage()
    await waitFor(() => expect(result.current.data?.map((row) => row.id)).toEqual(['a', 'old', 'z']))
    expect(fetchWithAuth.mock.calls[1][0]).toBe('/api/inventory/item-1/history?cursor=c1')
    expect(result.current.hasNextPage).toBe(false)
  })

  it('restarts at page one when the cursor is rejected with LIST_CURSOR_INVALID', async () => {
    fetchWithAuth
      .mockResolvedValueOnce(json(page(['a'], 'stale')))
      .mockResolvedValueOnce(json({ code: 'LIST_CURSOR_INVALID', message: 'bad' }, 400))
      .mockResolvedValue(json(page(['a', 'b'], null)))
    const { result } = renderHistory()
    await waitFor(() => expect(result.current.hasNextPage).toBe(true))

    await result.current.fetchNextPage()
    await waitFor(() => expect(result.current.data?.map((row) => row.id)).toEqual(['a', 'b']))
    expect(fetchWithAuth.mock.calls.at(-1)![0]).toBe('/api/inventory/item-1/history')
    expect(result.current.isFetchNextPageError).toBe(false)
  })
})
