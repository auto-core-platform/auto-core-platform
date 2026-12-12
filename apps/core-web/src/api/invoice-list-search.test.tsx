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
// A status sort keeps the list unpaged, so the browser search runs.
const query = (search: string): DataTableQueryParams => ({ page: 1, pageSize: 10, filters: [], sortField: 'status', sortDirection: 'asc', search })

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

describe('invoice list search (AUT-1589)', () => {
  beforeEach(() => {
    resetScopeContextClientForTests()
    seedValidatedScopeContextForTests({ scopeContext: 'sc-invoices', scopeContextDigest: DIGEST })
    vi.mocked(fetchWithAuth).mockResolvedValue({ ok: true, json: async () => invoices } as Response)
  })
  afterEach(() => vi.clearAllMocks())

  it.each(['DRAFT', 'paid'])('WHEN the search is the raw status value %s THEN no invoice matches while the unfiltered list has both', async (search) => {
    const { result, rerender } = renderHook(({ term }) => useInvoiceListState(query(term)), {
      wrapper: wrapper(),
      initialProps: { term: '' },
    })
    await waitFor(() => expect(result.current.rows.map((row) => row.id)).toEqual(['i-1', 'i-2']))
    expect(vi.mocked(fetchWithAuth).mock.calls.map((call) => String(call[0]))).toContainEqual(expect.stringMatching(/\/api\/sales\/invoices(\?|$)/))

    rerender({ term: search })
    await waitFor(() => expect(result.current.rows).toEqual([]))
  })

  it('WHEN the search is a customer name THEN that invoice matches', async () => {
    const { result } = renderHook(() => useInvoiceListState(query('moser')), { wrapper: wrapper() })
    await waitFor(() => expect(result.current.rows.map((row) => row.id)).toEqual(['i-2']))
  })
})
