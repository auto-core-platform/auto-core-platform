import { cleanup, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useWorkshopOrderListState } from './workshop-order-list'
import { useTyreSetListState } from './tyre-storage-list'
import { LIST_RETURN_GC_TIME_MS } from '@/lib/infinite-list-query'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn(() => new Promise(() => undefined)) }))

const query = { page: 1, pageSize: 50, filters: [] }

function cachedGcTimes(useList: () => unknown) {
  const client = new QueryClient()
  renderHook(useList, {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  })
  return client
    .getQueryCache()
    .getAll()
    .filter((entry) => entry.observers.some((observer) => observer.options.enabled !== false))
    .map((entry) => entry.options.gcTime)
}

describe('lists that open detail pages keep their rows cached (AUT-4026)', () => {
  afterEach(cleanup)

  it.each([
    ['unsorted workshop orders: blocks and count', () => useWorkshopOrderListState(query)],
    ['sorted workshop orders', () => useWorkshopOrderListState({ ...query, sortField: 'status', sortDirection: 'asc' })],
    ['tyre sets: blocks and count', () => useTyreSetListState('all', {}, query)],
  ])('WHEN the user stays on a detail page for a while THEN %s are still there', (_name, useList) => {
    const gcTimes = cachedGcTimes(useList)

    expect(gcTimes.length).toBeGreaterThan(0)
    expect(gcTimes).toEqual(gcTimes.map(() => LIST_RETURN_GC_TIME_MS))
    expect(LIST_RETURN_GC_TIME_MS).toBe(30 * 60 * 1000)
  })
})
