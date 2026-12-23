import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { refreshInfiniteLists, removeRowFromInfiniteLists } from '@/lib/infinite-list-query'
import { fetchWithAuth } from './client'
import { useMergeCustomer } from './customer-merge'
import { customerKeys } from './customers'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/lib/infinite-list-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/infinite-list-query')>()),
  removeRowFromInfiniteLists: vi.fn(),
  refreshInfiniteLists: vi.fn(),
}))

/** An active query, as on screen; `refetch` counts the loads after the first one. */
function watch(client: QueryClient, queryKey: readonly unknown[], refetch: () => Promise<unknown>) {
  client.setQueryData(queryKey, 'before')
  return new QueryObserver(client, { queryKey, queryFn: refetch, staleTime: Infinity }).subscribe(() => {})
}

async function merge(client: QueryClient) {
  vi.mocked(fetchWithAuth).mockResolvedValue({ ok: true, status: 200 } as Response)
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children)
  const { result } = renderHook(() => useMergeCustomer('source'), { wrapper })
  await result.current.mutateAsync({ targetCustomerId: 'target' })
}

describe('useMergeCustomer (AUT-2821)', () => {
  it('WHEN the merge succeeds THEN it resolves without waiting and never refetches the source', async () => {
    const client = new QueryClient()
    const sourceDetail = vi.fn(async () => 'after')
    const preview = vi.fn(async () => 'after')
    const hanging = vi.fn(() => new Promise<never>(() => {}))
    const stop = [
      watch(client, customerKeys.detail('source'), sourceDetail),
      watch(client, customerKeys.mergePreview('source', 'target'), preview),
      watch(client, customerKeys.detail('target'), hanging),
    ]

    await merge(client)

    expect(hanging).toHaveBeenCalled()
    expect(sourceDetail).not.toHaveBeenCalled()
    expect(preview).not.toHaveBeenCalled()
    expect(client.getQueryData(customerKeys.detail('source'))).toBeUndefined()
    expect(client.getQueryData(customerKeys.mergePreview('source', 'target'))).toBeUndefined()
    stop.forEach((unsubscribe) => unsubscribe())
  })

  it('WHEN the merge succeeds THEN the loaded cursor lists drop the source and reload', async () => {
    await merge(new QueryClient())

    expect(removeRowFromInfiniteLists).toHaveBeenCalledWith(expect.anything(), customerKeys.cursorLists(), 'source')
    expect(refreshInfiniteLists).toHaveBeenCalledWith(expect.anything(), customerKeys.cursorLists())
  })
})
