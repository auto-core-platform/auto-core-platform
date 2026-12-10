import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetScopeContextClientForTests, seedValidatedScopeContextForTests } from '@/auth/scope-context-client'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { fetchWithAuth } from './client'
import { resetCursorRecoveryForTests } from './cursor-recovery'
import { isVendorCursorEligible, useVendorListState } from './vendor-list'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

const DIGEST = 'digest-vendors'
const jsonResponse = (body: unknown): Response => ({ ok: true, json: async () => body }) as Response
const query = (overrides: Partial<DataTableQueryParams> = {}): DataTableQueryParams => ({
  page: 1,
  pageSize: 10,
  filters: [],
  ...overrides,
})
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
        data: [{ id: 'v-1' }],
        meta: { nextCursor: null, hasNextPage: false, limit: 50, scopeContextDigest: DIGEST },
      })
    }
    return jsonResponse({ data: [{ id: 'v-offset' }], meta: { total: 1, page: 1, pageSize: 10, pageCount: 1 } })
  })
}

describe('supplier list state (AUT-961)', () => {
  beforeEach(() => {
    resetScopeContextClientForTests()
    resetCursorRecoveryForTests()
    seedValidatedScopeContextForTests({ scopeContext: 'sc-vendors', scopeContextDigest: DIGEST })
    mockApi()
  })

  afterEach(() => vi.clearAllMocks())

  it('WHEN no sort or the name sort is active THEN the list is cursor eligible', () => {
    expect(isVendorCursorEligible(query())).toBe(true)
    expect(isVendorCursorEligible(query({ sortField: 'name' }))).toBe(true)
    for (const sortField of ['email', 'account_number']) {
      expect(isVendorCursorEligible(query({ sortField }))).toBe(false)
    }
  })

  it('WHEN inactive vendors are shown THEN list and count requests carry includeInactive', async () => {
    const { result } = renderHook(() => useVendorListState(query(), true), { wrapper: wrapper() })

    await waitFor(() => expect(result.current.vendors).toEqual([{ id: 'v-1' }]))
    const urls = vi.mocked(fetchWithAuth).mock.calls.map(urlOf)
    expect(urls.find((url) => url.pathname === '/api/vendors')?.searchParams.get('includeInactive')).toBe('true')
    expect(urls.find((url) => url.pathname === '/api/vendors/capped-count')?.searchParams.get('includeInactive')).toBe('true')
  })

  it('WHEN inactive vendors are not shown THEN no request carries includeInactive', async () => {
    const { result } = renderHook(() => useVendorListState(query()), { wrapper: wrapper() })

    await waitFor(() => expect(result.current.vendors).toEqual([{ id: 'v-1' }]))
    for (const url of vi.mocked(fetchWithAuth).mock.calls.map(urlOf)) {
      expect(url.searchParams.has('includeInactive')).toBe(false)
    }
  })

  it('WHEN a search is set THEN blocks load in cursor mode with it and a capped count is read', async () => {
    const { result } = renderHook(() => useVendorListState(query({ search: 'nord', sortField: 'name', sortDirection: 'asc' })), {
      wrapper: wrapper(),
    })

    await waitFor(() => expect(result.current.vendors).toEqual([{ id: 'v-1' }]))
    const urls = vi.mocked(fetchWithAuth).mock.calls.map(urlOf)
    const list = urls.find((url) => url.pathname === '/api/vendors')
    expect(Object.fromEntries(list?.searchParams ?? [])).toEqual({
      pagination: 'cursor',
      limit: '50',
      search: 'nord',
      sortField: 'name',
      sortDirection: 'asc',
    })
    await waitFor(() => {
      const count = vi.mocked(fetchWithAuth).mock.calls.map(urlOf).find((url) => url.pathname === '/api/vendors/capped-count')
      expect(Object.fromEntries(count?.searchParams ?? [])).toEqual({ search: 'nord' })
    })
  })

  it('WHEN a brand filter is set THEN list and count carry brandIds in cursor mode and the offset list in offset mode', async () => {
    const brandFilter = [{ field: 'supportedBrands', value: '1,2' }]
    const cursor = renderHook(() => useVendorListState(query({ filters: brandFilter })), { wrapper: wrapper() })
    await waitFor(() => expect(cursor.result.current.vendors).toEqual([{ id: 'v-1' }]))
    await waitFor(() => {
      const urls = vi.mocked(fetchWithAuth).mock.calls.map(urlOf)
      expect(urls.find((url) => url.pathname === '/api/vendors')?.searchParams.get('brandIds')).toBe('1,2')
      expect(urls.find((url) => url.pathname === '/api/vendors/capped-count')?.searchParams.get('brandIds')).toBe('1,2')
    })

    vi.clearAllMocks()
    mockApi()
    const offset = renderHook(() => useVendorListState(query({ sortField: 'email', filters: brandFilter })), { wrapper: wrapper() })
    await waitFor(() => expect(offset.result.current.vendors).toEqual([{ id: 'v-offset' }]))
    expect(urlOf(vi.mocked(fetchWithAuth).mock.calls[0]).searchParams.get('brandIds')).toBe('1,2')
  })

  it('WHEN the email sort is active THEN the offset list loads and nothing asks for a cursor', async () => {
    const { result } = renderHook(() => useVendorListState(query({ sortField: 'email', sortDirection: 'asc' })), {
      wrapper: wrapper(),
    })

    await waitFor(() => expect(result.current.vendors).toEqual([{ id: 'v-offset' }]))
    const urls = vi.mocked(fetchWithAuth).mock.calls.map(urlOf)
    expect(urls.every((url) => !url.searchParams.has('pagination') && !url.pathname.endsWith('capped-count'))).toBe(true)
    expect(Object.fromEntries(urls[0].searchParams)).toMatchObject({ page: '1', pageSize: '10', sortField: 'email' })
  })
})
