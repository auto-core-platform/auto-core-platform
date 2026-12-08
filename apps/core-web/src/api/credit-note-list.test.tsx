import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetScopeContextClientForTests, seedValidatedScopeContextForTests } from '@/auth/scope-context-client'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { fetchWithAuth } from './client'
import { creditNoteStatusFilter } from './credit-note-status-filter'
import { isCreditNoteCursorEligible, useCreditNoteDraftCount, useCreditNoteListState } from './credit-note-list'
import { resetCursorRecoveryForTests } from './cursor-recovery'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

const DIGEST = 'digest-credit-notes'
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
    if (target.includes('capped-count')) return jsonResponse({ count: 1, isCapped: false, scopeContextDigest: DIGEST })
    if (target.includes('pagination=cursor')) {
      return jsonResponse({
        data: [{ id: 'cn-1' }],
        meta: { nextCursor: null, hasNextPage: false, limit: 50, scopeContextDigest: DIGEST },
      })
    }
    return jsonResponse({ data: [{ id: 'cn-offset' }], meta: { total: 1, page: 1, pageSize: 10, pageCount: 1 } })
  })
}

describe('credit note list state (AUT-960)', () => {
  beforeEach(() => {
    resetScopeContextClientForTests()
    resetCursorRecoveryForTests()
    seedValidatedScopeContextForTests({ scopeContext: 'sc-credit-notes', scopeContextDigest: DIGEST })
    mockApi()
  })

  afterEach(() => vi.clearAllMocks())

  it('WHEN no sort or the date sort is active THEN the list is cursor eligible', () => {
    expect(isCreditNoteCursorEligible(query())).toBe(true)
    expect(isCreditNoteCursorEligible(query({ sortField: 'date', sortDirection: 'desc' }))).toBe(true)
    expect(isCreditNoteCursorEligible(query({ sortField: 'totalGross' }))).toBe(false)
    expect(isCreditNoteCursorEligible(query({ sortField: 'creditNumber' }))).toBe(false)
  })

  it('WHEN the date sort is active THEN blocks load in cursor mode with the capped count and no offset request', async () => {
    const { result } = renderHook(() => useCreditNoteListState(query({ sortField: 'date', sortDirection: 'desc', search: 'Kulanz' })), {
      wrapper: wrapper(),
    })

    await waitFor(() => expect(result.current.notes).toEqual([{ id: 'cn-1' }]))
    const calls = vi.mocked(fetchWithAuth).mock.calls
    const list = calls.map(urlOf).find((url) => url.pathname === '/api/credit-notes')
    expect(Object.fromEntries(list?.searchParams ?? [])).toEqual({
      pagination: 'cursor',
      limit: '50',
      search: 'Kulanz',
      sortField: 'date',
      sortDirection: 'desc',
    })
    await waitFor(() =>
      expect(calls.map(urlOf).some((url) => url.pathname === '/api/credit-notes/capped-count')).toBe(true),
    )
    expect(calls.map(urlOf).some((url) => url.searchParams.has('page'))).toBe(false)
  })

  it('WHEN another sort is active THEN the offset list loads and nothing asks for a cursor', async () => {
    const { result } = renderHook(() => useCreditNoteListState(query({ sortField: 'totalGross', sortDirection: 'asc' })), {
      wrapper: wrapper(),
    })

    await waitFor(() => expect(result.current.notes).toEqual([{ id: 'cn-offset' }]))
    const urls = vi.mocked(fetchWithAuth).mock.calls.map(urlOf)
    expect(urls.every((url) => !url.searchParams.has('pagination') && !url.pathname.endsWith('capped-count'))).toBe(true)
    expect(Object.fromEntries(urls[0].searchParams)).toEqual({ page: '1', limit: '10' })
  })

  it('WHEN filter_status is DRAFT THEN list and capped count both carry the status; unknown values are ignored', async () => {
    const draft = query({ filters: [{ field: 'status', value: 'DRAFT' }] })
    expect(creditNoteStatusFilter(draft)).toBe('DRAFT')
    expect(creditNoteStatusFilter(query({ filters: [{ field: 'status', value: 'BOGUS' }] }))).toBeUndefined()

    const { result } = renderHook(() => useCreditNoteListState(draft), { wrapper: wrapper() })

    await waitFor(() => expect(result.current.notes).toEqual([{ id: 'cn-1' }]))
    await waitFor(() =>
      expect(vi.mocked(fetchWithAuth).mock.calls.map(urlOf).some((url) => url.pathname.endsWith('capped-count'))).toBe(true),
    )
    const urls = vi.mocked(fetchWithAuth).mock.calls.map(urlOf)
    expect(urls.every((url) => url.searchParams.get('status') === 'DRAFT')).toBe(true)
  })

  it('WHEN the draft count is read THEN it asks the scoped capped count for drafts and returns the number', async () => {
    const { result } = renderHook(() => useCreditNoteDraftCount(), { wrapper: wrapper() })

    await waitFor(() => expect(result.current).toBe(1))
    const url = urlOf(vi.mocked(fetchWithAuth).mock.calls[0])
    expect(url.pathname).toBe('/api/credit-notes/capped-count')
    expect(url.searchParams.get('status')).toBe('DRAFT')
  })

  it('WHEN the draft count request fails THEN no number is shown', async () => {
    vi.mocked(fetchWithAuth).mockRejectedValue(new Error('boom'))
    const { result } = renderHook(() => useCreditNoteDraftCount(), { wrapper: wrapper() })

    await waitFor(() => expect(vi.mocked(fetchWithAuth)).toHaveBeenCalled())
    expect(result.current).toBeUndefined()
  })
})
