import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { removeRowFromInfiniteLists } from '@/lib/infinite-list-query'
import { fetchWithAuth } from './client'
import { customerKeys, useDeleteCustomer } from './customers'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/lib/infinite-list-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/infinite-list-query')>()),
  removeRowFromInfiniteLists: vi.fn(),
}))

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  return createElement(QueryClientProvider, { client }, children)
}

describe('useDeleteCustomer (AUT-2817)', () => {
  it('WHEN a customer is deleted THEN its row leaves the loaded cursor lists', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue({ ok: true, status: 200, json: async () => ({ id: 'c-1' }) } as Response)
    const { result } = renderHook(() => useDeleteCustomer(), { wrapper })
    await result.current.mutateAsync('c-1')
    await waitFor(() => expect(removeRowFromInfiniteLists).toHaveBeenCalledWith(expect.anything(), customerKeys.cursorLists(), 'c-1'))
  })
})
