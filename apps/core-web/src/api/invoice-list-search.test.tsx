import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetScopeContextClientForTests, seedValidatedScopeContextForTests } from '@/auth/scope-context-client'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { fetchWithAuth } from './client'
import { useInvoiceListState } from './invoice-list'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

const DIGEST = 'digest-invoices'
const invoices = [
  { id: 'i-1', status: 'DRAFT', draft_number: 'RE-D-6', customer: { type: 'PERSON', first_name: 'Anna', last_name: 'Berger' } },
  { id: 'i-2', status: 'PAID', invoice_number: 'RE-2026-1', customer: { type: 'PERSON', first_name: 'Max', last_name: 'Moser' } },
]
// A status sort keeps the list unpaged.
const query = (search: string): DataTableQueryParams => ({ page: 1, pageSize: 10, filters: [], sortField: 'status', sortDirection: 'asc', search })

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

describe('invoice list search in the unpaged list', () => {
  beforeEach(() => {
    resetScopeContextClientForTests()
    seedValidatedScopeContextForTests({ scopeContext: 'sc-invoices', scopeContextDigest: DIGEST })
    // The API searches; this mock answers a search with the Moser invoice only.
    vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
      const search = new URL(String(url), 'http://acp.test').searchParams.get('search')
      return { ok: true, json: async () => (search ? [invoices[1]] : invoices) } as Response
    })
  })
  afterEach(() => vi.clearAllMocks())

  it('WHEN the unpaged list is searched THEN the API gets the term and its matches are listed (AUT-3331)', async () => {
    const { result, rerender } = renderHook(({ term }) => useInvoiceListState(query(term)), {
      wrapper: wrapper(),
      initialProps: { term: '' },
    })
    await waitFor(() => expect(result.current.rows.map((row) => row.id)).toEqual(['i-1', 'i-2']))
    rerender({ term: ' re 2026 0001 ' })
    await waitFor(() => expect(result.current.rows.map((row) => row.id)).toEqual(['i-2']))
    expect(vi.mocked(fetchWithAuth).mock.calls.map((call) => String(call[0]))).toContain(
      '/api/sales/invoices?limit=100&page=1&search=re%202026%200001',
    )
  })

  it('WHEN the search is % THEN it is sent encoded and not treated as no search (AUT-3331)', async () => {
    renderHook(() => useInvoiceListState(query('%')), { wrapper: wrapper() })
    await waitFor(() =>
      expect(vi.mocked(fetchWithAuth).mock.calls.map((call) => String(call[0]))).toContain(
        '/api/sales/invoices?limit=100&page=1&search=%25',
      ),
    )
  })
})
