import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetScopeContextClientForTests, seedValidatedScopeContextForTests } from '@/auth/scope-context-client'
import { fetchWithAuth } from './client'
import { resetCursorRecoveryForTests } from './cursor-recovery'
import { isGewaehrleistungDueCursorEligible, useGewaehrleistungDueListState } from './gewaehrleistung-due-list'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

const DIGEST = 'digest-gewaehrleistung-due'
const jsonResponse = (body: unknown): Response => ({ ok: true, json: async () => body }) as Response
const urlOf = (call: unknown[]) => new URL(String(call[0]), 'http://acp.test')

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

function mockApi() {
  vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
    const target = String(url)
    if (target.includes('capped-count')) return jsonResponse({ count: 1000, isCapped: true, scopeContextDigest: DIGEST })
    if (target.includes('pagination=cursor')) {
      return jsonResponse({
        data: [{ id: 'sale-1' }],
        meta: { nextCursor: null, hasNextPage: false, limit: 50, scopeContextDigest: DIGEST },
      })
    }
    return jsonResponse({ data: [{ id: 'sale-unpaged' }], meta: { total: 1, page: 1, pageSize: 1, pageCount: 1 } })
  })
}

describe('warranty due list state (AUT-963)', () => {
  beforeEach(() => {
    resetScopeContextClientForTests()
    resetCursorRecoveryForTests()
    seedValidatedScopeContextForTests({ scopeContext: 'sc-gewaehrleistung', scopeContextDigest: DIGEST })
    mockApi()
  })

  afterEach(() => vi.clearAllMocks())

  it('WHEN there is no search THEN no sort and the end-day sort are cursor eligible; search and other sorts are not', () => {
    expect(isGewaehrleistungDueCursorEligible({})).toBe(true)
    expect(isGewaehrleistungDueCursorEligible({ sortField: 'warrantyEnds', sortDirection: 'desc' })).toBe(true)
    expect(isGewaehrleistungDueCursorEligible({ search: '  ' })).toBe(true)
    expect(isGewaehrleistungDueCursorEligible({ search: 'golf' })).toBe(false)
    expect(isGewaehrleistungDueCursorEligible({ sortField: 'customer' })).toBe(false)
  })

  it('WHEN the default order is shown THEN blocks load in cursor mode for the window and a capped count is read', async () => {
    const { result } = renderHook(() => useGewaehrleistungDueListState(60, 'ACTIVE', {}), { wrapper: wrapper() })

    await waitFor(() => expect(result.current.rows).toEqual([{ id: 'sale-1' }]))
    expect(result.current.infinite).toBe(true)
    const list = vi.mocked(fetchWithAuth).mock.calls.map(urlOf).find((url) => url.pathname === '/api/vehicle-stock/gewaehrleistung-due')
    expect(Object.fromEntries(list?.searchParams ?? [])).toEqual({ pagination: 'cursor', limit: '50', endsWithinDays: '60', followUpStand: 'ACTIVE' })
    await waitFor(() => {
      const count = vi
        .mocked(fetchWithAuth)
        .mock.calls.map(urlOf)
        .find((url) => url.pathname === '/api/vehicle-stock/gewaehrleistung-due/capped-count')
      expect(Object.fromEntries(count?.searchParams ?? [])).toEqual({ endsWithinDays: '60', followUpStand: 'ACTIVE' })
    })
  })

  it('WHEN the end-day column is sorted descending THEN the cursor list carries the API sort', async () => {
    const { result } = renderHook(
      () => useGewaehrleistungDueListState(30, 'ACTIVE', { sortField: 'warrantyEnds', sortDirection: 'desc' }),
      { wrapper: wrapper() },
    )

    await waitFor(() => expect(result.current.rows).toEqual([{ id: 'sale-1' }]))
    const list = vi.mocked(fetchWithAuth).mock.calls.map(urlOf).find((url) => url.pathname === '/api/vehicle-stock/gewaehrleistung-due')
    expect(Object.fromEntries(list?.searchParams ?? [])).toMatchObject({
      sortField: 'gewaehrleistung_ends_on',
      sortDirection: 'desc',
    })
  })

  it('WHEN a stand is chosen THEN the cursor list and its count carry it', async () => {
    const { result } = renderHook(() => useGewaehrleistungDueListState(30, 'DONE', {}), { wrapper: wrapper() })

    await waitFor(() => expect(result.current.rows).toEqual([{ id: 'sale-1' }]))
    const list = vi.mocked(fetchWithAuth).mock.calls.map(urlOf).find((url) => url.pathname === '/api/vehicle-stock/gewaehrleistung-due')
    expect(list?.searchParams.get('followUpStand')).toBe('DONE')
  })

  it('WHEN a search is active THEN the unpaged list loads and nothing asks for a cursor', async () => {
    const { result } = renderHook(() => useGewaehrleistungDueListState(30, 'ACTIVE', { search: 'golf' }), { wrapper: wrapper() })

    await waitFor(() => expect(result.current.rows).toEqual([{ id: 'sale-unpaged' }]))
    expect(result.current.infinite).toBe(false)
    const urls = vi.mocked(fetchWithAuth).mock.calls.map(urlOf)
    expect(urls.every((url) => !url.searchParams.has('pagination') && !url.pathname.endsWith('capped-count'))).toBe(true)
    expect(Object.fromEntries(urls[0].searchParams)).toEqual({ endsWithinDays: '30', followUpStand: 'ACTIVE' })
  })
})
