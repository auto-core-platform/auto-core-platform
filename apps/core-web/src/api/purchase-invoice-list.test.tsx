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
    for (const sortField of ['vendor_name', 'status', 'total_amount', 'skonto_deadline']) {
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
    expect(Object.fromEntries(urls[0].searchParams)).toEqual({ page: '1', pageSize: '10', sortBy: 'status', order: 'asc' })
  })

  it('WHEN the user searches THEN the cursor list and the capped count both carry the search', async () => {
    const { result } = renderHook(() => usePurchaseInvoiceListState(query({ search: ' UIA-ER-02 ' })), { wrapper: wrapper() })

    await waitFor(() => expect(result.current.bills).toEqual([{ id: 'pi-1' }]))
    await waitFor(() =>
      expect(vi.mocked(fetchWithAuth).mock.calls.map(urlOf).some((url) => url.pathname.endsWith('capped-count'))).toBe(true),
    )
    const urls = vi.mocked(fetchWithAuth).mock.calls.map(urlOf)
    for (const url of urls) expect(url.searchParams.get('search')).toBe('UIA-ER-02')
  })

  it('WHEN the legacy bill number filter is set THEN it acts as the search', async () => {
    renderHook(
      () => usePurchaseInvoiceListState(query({ filters: [{ field: 'vendor_invoice_number', value: 'ER-7' }] })),
      { wrapper: wrapper() },
    )

    await waitFor(() => expect(vi.mocked(fetchWithAuth)).toHaveBeenCalled())
    expect(urlOf(vi.mocked(fetchWithAuth).mock.calls[0]).searchParams.get('search')).toBe('ER-7')
  })

  it('WHEN a status sort and a search are active THEN the offset list sends the search', async () => {
    const { result } = renderHook(
      () => usePurchaseInvoiceListState(query({ sortField: 'status', sortDirection: 'asc', search: 'Volkswagen' })),
      { wrapper: wrapper() },
    )

    await waitFor(() => expect(result.current.bills).toEqual([{ id: 'pi-offset' }]))
    expect(Object.fromEntries(urlOf(vi.mocked(fetchWithAuth).mock.calls[0]).searchParams)).toEqual({
      page: '1',
      pageSize: '10',
      search: 'Volkswagen',
      sortBy: 'status',
      order: 'asc',
    })
  })

  it.each([
    ['vendor_name', 'vendor.name'],
    ['total_amount', 'total_amount'],
    ['skonto_deadline', 'skonto_deadline'],
  ])('WHEN the %s column is sorted on page 2 THEN the offset list sends sortBy=%s with the filters', async (sortField, sortBy) => {
    renderHook(
      () =>
        usePurchaseInvoiceListState(
          query({ page: 2, sortField, sortDirection: 'desc', search: 'ER', filters: [{ field: 'status', value: 'POSTED' }] }),
        ),
      { wrapper: wrapper() },
    )

    await waitFor(() => expect(vi.mocked(fetchWithAuth)).toHaveBeenCalled())
    expect(Object.fromEntries(urlOf(vi.mocked(fetchWithAuth).mock.calls[0]).searchParams)).toEqual({
      page: '2',
      pageSize: '10',
      search: 'ER',
      status: 'POSTED',
      sortBy,
      order: 'desc',
    })
  })

  it('WHEN the URL names a sort the server does not know THEN no sortBy is sent', async () => {
    renderHook(() => usePurchaseInvoiceListState(query({ sortField: 'invoice_number', sortDirection: 'asc' })), {
      wrapper: wrapper(),
    })

    await waitFor(() => expect(vi.mocked(fetchWithAuth)).toHaveBeenCalled())
    expect(urlOf(vi.mocked(fetchWithAuth).mock.calls[0]).searchParams.has('sortBy')).toBe(false)
  })

  it('WHEN a sorted offset list is exported THEN every page is read with the same filters and sort, up to the cap', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
      const page = Number(new URL(String(url), 'http://localhost').searchParams.get('page'))
      const body = { data: [{ id: `pi-${page}` }], meta: { total: 3, page, pageSize: 100, pageCount: 3, scopeContextDigest: DIGEST } }
      return jsonResponse(body)
    })
    const { result } = renderHook(
      () => usePurchaseInvoiceListState(query({ page: 2, sortField: 'skonto_deadline', sortDirection: 'asc', filters: [{ field: 'status', value: 'POSTED' }] })),
      { wrapper: wrapper() },
    )
    await waitFor(() => expect(result.current.exportAllRows).toBeDefined())
    vi.mocked(fetchWithAuth).mockClear()

    await expect(result.current.exportAllRows!(2000)).resolves.toEqual({ rows: [{ id: 'pi-1' }, { id: 'pi-2' }, { id: 'pi-3' }], capped: false })
    expect(vi.mocked(fetchWithAuth).mock.calls.map((call) => Object.fromEntries(urlOf(call).searchParams))).toEqual(
      ['1', '2', '3'].map((page) => ({ page, pageSize: '100', status: 'POSTED', sortBy: 'skonto_deadline', order: 'asc' })),
    )
    await expect(result.current.exportAllRows!(2)).resolves.toEqual({ rows: [{ id: 'pi-1' }, { id: 'pi-2' }], capped: true })
  })
})

describe('pay this week (AUT-2768)', () => {
  const payWeek = { field: 'due', value: 'pay_week' }

  it('uses offset pages for the date order and keeps the cursor for other column sorts', () => {
    expect(isPurchaseInvoiceCursorEligible(query({ filters: [payWeek] }))).toBe(false)
    expect(isPurchaseInvoiceCursorEligible(query({ filters: [payWeek], sortField: 'due_date' }))).toBe(false)
    expect(isPurchaseInvoiceCursorEligible(query({ filters: [payWeek], sortField: 'invoice_date' }))).toBe(true)
    expect(isPurchaseInvoiceCursorEligible(query({ filters: [{ field: 'due', value: 'overdue' }], sortField: 'due_date' }))).toBe(true)
  })
})
