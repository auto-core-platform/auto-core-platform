import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetScopeContextClientForTests, seedValidatedScopeContextForTests } from '@/auth/scope-context-client'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { fetchWithAuth } from './client'
import { resetCursorRecoveryForTests } from './cursor-recovery'
import { isPurchaseOrderCursorEligible, usePurchaseOrderListState } from './purchase-order-list'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

const DIGEST = 'digest-purchase-orders'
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
        data: [{ id: 'po-1' }],
        meta: { nextCursor: null, hasNextPage: false, limit: 50, scopeContextDigest: DIGEST },
      })
    }
    return jsonResponse({ data: [{ id: 'po-offset' }], meta: { total: 1, page: 1, pageSize: 10, pageCount: 1 } })
  })
}

describe('purchase order list state (AUT-961)', () => {
  beforeEach(() => {
    resetScopeContextClientForTests()
    resetCursorRecoveryForTests()
    seedValidatedScopeContextForTests({ scopeContext: 'sc-purchase-orders', scopeContextDigest: DIGEST })
    mockApi()
  })

  afterEach(() => vi.clearAllMocks())

  it('WHEN no sort or a scalar column sort is active THEN the list is cursor eligible', () => {
    expect(isPurchaseOrderCursorEligible(query())).toBe(true)
    for (const sortField of ['createdAt', 'order_number']) {
      expect(isPurchaseOrderCursorEligible(query({ sortField }))).toBe(true)
    }
    for (const sortField of ['vendor', 'status', 'items']) {
      expect(isPurchaseOrderCursorEligible(query({ sortField }))).toBe(false)
    }
  })

  it('WHEN search and status are set THEN blocks load in cursor mode with those filters and a capped count is read', async () => {
    const { result } = renderHook(
      () =>
        usePurchaseOrderListState(
          query({ search: 'PO-1', filters: [{ field: 'status', value: 'DRAFT' }], sortField: 'createdAt', sortDirection: 'desc' }),
        ),
      { wrapper: wrapper() },
    )

    await waitFor(() => expect(result.current.orders).toEqual([{ id: 'po-1' }]))
    const urls = vi.mocked(fetchWithAuth).mock.calls.map(urlOf)
    const list = urls.find((url) => url.pathname === '/api/purchase-orders')
    expect(Object.fromEntries(list?.searchParams ?? [])).toEqual({
      pagination: 'cursor',
      limit: '50',
      search: 'PO-1',
      status: 'DRAFT',
      sortField: 'createdAt',
      sortDirection: 'desc',
    })
    await waitFor(() => {
      const count = vi.mocked(fetchWithAuth).mock.calls.map(urlOf).find((url) => url.pathname === '/api/purchase-orders/capped-count')
      expect(Object.fromEntries(count?.searchParams ?? [])).toEqual({ search: 'PO-1', status: 'DRAFT' })
    })
  })

  it('WHEN no status is in the URL THEN the list asks for sent and partial orders; ALL asks for no status', async () => {
    const open = renderHook(() => usePurchaseOrderListState(query({})), { wrapper: wrapper() })
    await waitFor(() => expect(open.result.current.orders).toEqual([{ id: 'po-1' }]))
    const openList = vi.mocked(fetchWithAuth).mock.calls.map(urlOf).find((url) => url.pathname === '/api/purchase-orders')
    expect(openList?.searchParams.get('status')).toBe('in_transit')

    vi.mocked(fetchWithAuth).mockClear()
    const all = renderHook(() => usePurchaseOrderListState(query({ filters: [{ field: 'status', value: 'ALL' }] })), {
      wrapper: wrapper(),
    })
    await waitFor(() => expect(all.result.current.orders).toEqual([{ id: 'po-1' }]))
    const allList = vi.mocked(fetchWithAuth).mock.calls.map(urlOf).find((url) => url.pathname === '/api/purchase-orders')
    expect(allList?.searchParams.has('status')).toBe(false)
  })

  it('WHEN the vendor sort is active THEN the offset list loads and nothing asks for a cursor', async () => {
    const { result } = renderHook(() => usePurchaseOrderListState(query({ sortField: 'vendor', sortDirection: 'asc' })), {
      wrapper: wrapper(),
    })

    await waitFor(() => expect(result.current.orders).toEqual([{ id: 'po-offset' }]))
    const urls = vi.mocked(fetchWithAuth).mock.calls.map(urlOf)
    expect(urls.every((url) => !url.searchParams.has('pagination') && !url.pathname.endsWith('capped-count'))).toBe(true)
    expect(Object.fromEntries(urls[0].searchParams)).toMatchObject({ page: '1', pageSize: '10', sortField: 'vendor.name' })
  })
})
