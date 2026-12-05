import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetScopeContextClientForTests, seedValidatedScopeContextForTests } from '@/auth/scope-context-client'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { fetchWithAuth } from './client'
import { resetCursorRecoveryForTests } from './cursor-recovery'
import { isPurchaseInvoiceCursorEligible, usePurchaseInvoiceListState } from './purchase-invoice-list'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

const DIGEST = 'digest-purchase-invoices'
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
        data: [{ id: 'pi-1' }],
        meta: { nextCursor: null, hasNextPage: false, limit: 50, scopeContextDigest: DIGEST },
      })
    }
    return jsonResponse({ data: [{ id: 'pi-offset' }], meta: { total: 1, page: 1, pageSize: 10, pageCount: 1 } })
  })
}

describe('purchase invoice list state (AUT-960)', () => {
  beforeEach(() => {
    resetScopeContextClientForTests()
    resetCursorRecoveryForTests()
    seedValidatedScopeContextForTests({ scopeContext: 'sc-purchase-invoices', scopeContextDigest: DIGEST })
    mockApi()
  })

  afterEach(() => vi.clearAllMocks())

  it('WHEN a scalar column sort or no sort is active THEN the list is cursor eligible', () => {
    expect(isPurchaseInvoiceCursorEligible(query())).toBe(true)
    for (const sortField of ['due_date', 'invoice_date', 'vendor_invoice_number']) {
      expect(isPurchaseInvoiceCursorEligible(query({ sortField }))).toBe(true)
    }
    for (const sortField of ['vendor.name', 'status', 'total_amount']) {
      expect(isPurchaseInvoiceCursorEligible(query({ sortField }))).toBe(false)
    }
  })

  it('WHEN the due date sort is active THEN blocks load in cursor mode and a capped count is read', async () => {
    const { result } = renderHook(() => usePurchaseInvoiceListState(query({ sortField: 'due_date', sortDirection: 'asc' })), {
      wrapper: wrapper(),
    })

    await waitFor(() => expect(result.current.bills).toEqual([{ id: 'pi-1' }]))
    const urls = vi.mocked(fetchWithAuth).mock.calls.map(urlOf)
    const list = urls.find((url) => url.pathname === '/api/purchase-invoices')
    expect(Object.fromEntries(list?.searchParams ?? [])).toEqual({
      pagination: 'cursor',
      limit: '50',
      sortField: 'due_date',
      sortDirection: 'asc',
    })
    await waitFor(() =>
      expect(
        vi.mocked(fetchWithAuth).mock.calls.map(urlOf).some((url) => url.pathname === '/api/purchase-invoices/capped-count'),
      ).toBe(true),
    )
  })

  it('WHEN the status sort is active THEN the offset list loads and nothing asks for a cursor', async () => {
    const { result } = renderHook(() => usePurchaseInvoiceListState(query({ sortField: 'status', sortDirection: 'asc' })), {
      wrapper: wrapper(),
    })

    await waitFor(() => expect(result.current.bills).toEqual([{ id: 'pi-offset' }]))
    const urls = vi.mocked(fetchWithAuth).mock.calls.map(urlOf)
    expect(urls.every((url) => !url.searchParams.has('pagination') && !url.pathname.endsWith('capped-count'))).toBe(true)
    expect(Object.fromEntries(urls[0].searchParams)).toEqual({ page: '1', pageSize: '10' })
  })
})
