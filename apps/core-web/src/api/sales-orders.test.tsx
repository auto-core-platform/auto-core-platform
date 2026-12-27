import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from './client'
import { salesOrderKeys, useCreateInvoiceFromOrder, useDeleteSalesOrder, useUpdateSalesOrder } from './sales-orders'
import type { SalesOrder } from './types'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

const jsonResponse = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response

const order = (id: string, status: string) => ({ id, status }) as unknown as SalesOrder

function harness() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const cursorKey = salesOrderKeys.cursorList({ search: undefined })
  queryClient.setQueryData(cursorKey, {
    pages: [{ data: [order('so-1', 'DRAFT'), order('so-2', 'DRAFT')], meta: { nextCursor: null, hasNextPage: false } }],
    pageParams: [undefined],
  })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  return { queryClient, cursorKey, wrapper }
}

const rowsOf = (queryClient: QueryClient, key: readonly unknown[]) =>
  queryClient.getQueryData<{ pages: Array<{ data: Array<{ id: string; status: string }> }> }>(key)?.pages[0].data

describe('sales order list cache sync (AUT-1628)', () => {
  afterEach(() => vi.clearAllMocks())

  it('WHEN an order is deleted THEN the cursor list drops its row without a reload', async () => {
    const { queryClient, cursorKey, wrapper } = harness()
    vi.mocked(fetchWithAuth).mockResolvedValue(jsonResponse({}))
    const { result } = renderHook(() => useDeleteSalesOrder(), { wrapper })
    await act(async () => {
      await result.current.mutateAsync('so-1')
    })
    expect(rowsOf(queryClient, cursorKey)?.map((row) => row.id)).toEqual(['so-2'])
  })

  it('WHEN an invoice is created from an order THEN the cursor list row shows the new status', async () => {
    const { queryClient, cursorKey, wrapper } = harness()
    vi.mocked(fetchWithAuth).mockImplementation(async (url) =>
      String(url).endsWith('/create-invoice') ? jsonResponse({ id: 'inv-1' }) : jsonResponse(order('so-1', 'CONFIRMED')),
    )
    const { result } = renderHook(() => useCreateInvoiceFromOrder(), { wrapper })
    await act(async () => {
      await result.current.mutateAsync('so-1')
    })
    await waitFor(() => expect(rowsOf(queryClient, cursorKey)?.map((row) => row.status)).toEqual(['CONFIRMED', 'DRAFT']))
  })

  it('WHEN lines are saved THEN the cursor row holds their totals and price flags and stays flagged outdated (AUT-3378)', async () => {
    const { queryClient, cursorKey, wrapper } = harness()
    const items = [{ id: 'l1', total: '20', below_cost: true }]
    vi.mocked(fetchWithAuth).mockResolvedValue(jsonResponse({ id: 'so-1', total_amount: '20', items }))
    const { result } = renderHook(() => useUpdateSalesOrder(), { wrapper })
    await act(async () => {
      await result.current.mutateAsync({ id: 'so-1', data: { items: [] } })
    })
    expect(rowsOf(queryClient, cursorKey)).toEqual([
      { id: 'so-1', status: 'DRAFT', total_amount: '20', items },
      { id: 'so-2', status: 'DRAFT' },
    ])
    expect(queryClient.getQueryState(cursorKey)?.isInvalidated).toBe(true)
  })

  it('WHEN an order is deleted THEN an exact count drops by one and a capped count stays flagged outdated', async () => {
    const { queryClient, wrapper } = harness()
    const exact = salesOrderKeys.cappedCount({})
    const capped = salesOrderKeys.cappedCount({ status: 'SHIPPED' })
    queryClient.setQueryData(exact, { count: 2, isCapped: false })
    queryClient.setQueryData(capped, { count: 1000, isCapped: true })
    vi.mocked(fetchWithAuth).mockResolvedValue(jsonResponse({}))
    const { result } = renderHook(() => useDeleteSalesOrder(), { wrapper })
    await act(async () => {
      await result.current.mutateAsync('so-1')
    })
    expect(queryClient.getQueryData(exact)).toEqual({ count: 1, isCapped: false })
    expect(queryClient.getQueryData(capped)).toEqual({ count: 1000, isCapped: true })
    expect(queryClient.getQueryState(capped)?.isInvalidated).toBe(true)
  })

  it('WHEN the order is in a status-filtered list THEN the status patch keeps that list flagged outdated', async () => {
    const { queryClient, wrapper } = harness()
    const filtered = salesOrderKeys.cursorList({ status: 'DRAFT' })
    queryClient.setQueryData(filtered, { pages: [{ data: [order('so-1', 'DRAFT')], meta: {} }], pageParams: [undefined] })
    vi.mocked(fetchWithAuth).mockImplementation(async (url) =>
      String(url).endsWith('/create-invoice') ? jsonResponse({ id: 'inv-1' }) : jsonResponse(order('so-1', 'CONFIRMED')),
    )
    const { result } = renderHook(() => useCreateInvoiceFromOrder(), { wrapper })
    await act(async () => {
      await result.current.mutateAsync('so-1')
    })
    await waitFor(() => expect(queryClient.getQueryState(filtered)?.isInvalidated).toBe(true))
  })

  it('WHEN the status read fails after invoice creation THEN the list is flagged outdated instead of showing a wrong status', async () => {
    const { queryClient, cursorKey, wrapper } = harness()
    vi.mocked(fetchWithAuth).mockImplementation(async (url) =>
      String(url).endsWith('/create-invoice') ? jsonResponse({ id: 'inv-1' }) : ({ ok: false, status: 500 } as Response),
    )
    const { result } = renderHook(() => useCreateInvoiceFromOrder(), { wrapper })
    await act(async () => {
      await result.current.mutateAsync('so-1')
    })
    await waitFor(() => expect(queryClient.getQueryState(cursorKey)?.isInvalidated).toBe(true))
  })
})
