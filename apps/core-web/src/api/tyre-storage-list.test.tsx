import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetScopeContextClientForTests, seedValidatedScopeContextForTests } from '@/auth/scope-context-client'
import { fetchWithAuth } from './client'
import { resetCursorRecoveryForTests } from './cursor-recovery'
import { isTyreSetCursorEligible, useTyreSetListState } from './tyre-storage-list'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

const DIGEST = 'digest-tyre-sets'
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
        data: [{ id: 'ts-1' }],
        meta: { nextCursor: null, hasNextPage: false, limit: 50, scopeContextDigest: DIGEST },
      })
    }
    return jsonResponse({ data: [{ id: 'ts-offset' }], meta: { total: 1, page: 1, pageSize: 25, pageCount: 1 } })
  })
}

describe('tyre storage list state (AUT-962)', () => {
  beforeEach(() => {
    resetScopeContextClientForTests()
    resetCursorRecoveryForTests()
    seedValidatedScopeContextForTests({ scopeContext: 'sc-tyre-sets', scopeContextDigest: DIGEST })
    mockApi()
  })

  afterEach(() => vi.clearAllMocks())

  it('WHEN the full list has no sort THEN it is cursor eligible; the due view and any sort are not', () => {
    expect(isTyreSetCursorEligible('all', {})).toBe(true)
    expect(isTyreSetCursorEligible('all', { sortField: 'season' })).toBe(false)
    expect(isTyreSetCursorEligible('due', {})).toBe(false)
  })

  it('WHEN filters are set THEN blocks load in cursor mode with those filters and a capped count is read', async () => {
    const { result } = renderHook(
      () => useTyreSetListState('all', { search: 'W-1', season: 'WINTER', page: 1, pageSize: 25 }, { page: 1, pageSize: 25 }),
      { wrapper: wrapper() },
    )

    await waitFor(() => expect(result.current.rows).toEqual([{ id: 'ts-1' }]))
    const urls = vi.mocked(fetchWithAuth).mock.calls.map(urlOf)
    const list = urls.find((url) => url.pathname === '/api/tyre-sets')
    expect(Object.fromEntries(list?.searchParams ?? [])).toEqual({
      pagination: 'cursor',
      limit: '50',
      vehicleSearch: 'W-1',
      season: 'WINTER',
    })
    await waitFor(() => {
      const count = vi.mocked(fetchWithAuth).mock.calls.map(urlOf).find((url) => url.pathname === '/api/tyre-sets/capped-count')
      expect(Object.fromEntries(count?.searchParams ?? [])).toEqual({ vehicleSearch: 'W-1', season: 'WINTER' })
    })
  })

  it('WHEN a column sort is active THEN the offset list loads and nothing asks for a cursor', async () => {
    const { result } = renderHook(
      () => useTyreSetListState('all', { status: 'IN_STORAGE' }, { sortField: 'season', page: 2, pageSize: 25 }),
      { wrapper: wrapper() },
    )

    await waitFor(() => expect(result.current.rows).toEqual([{ id: 'ts-offset' }]))
    const urls = vi.mocked(fetchWithAuth).mock.calls.map(urlOf)
    expect(urls.every((url) => !url.searchParams.has('pagination') && !url.pathname.endsWith('capped-count'))).toBe(true)
    expect(Object.fromEntries(urls[0].searchParams)).toEqual({ status: 'IN_STORAGE', page: '2', pageSize: '25' })
  })
})
