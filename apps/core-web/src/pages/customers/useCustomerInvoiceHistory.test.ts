import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchCustomerInvoiceHistoryPage } from '@/api/customers'
import type { CustomerDetailResponse } from './customer-detail-model'
import { useCustomerInvoiceHistory } from './useCustomerInvoiceHistory'

vi.mock('@/api/customers', () => ({ fetchCustomerInvoiceHistoryPage: vi.fn() }))

const rows = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: `inv-${from + i}`, invoice_number: `RE-${from + i}`, status: 'PAID', date: '2026-04-01', total_gross: '1' }))

const customer = (id: string, total: number, invoices = rows(1, 20)) =>
  ({ id, invoices, invoices_meta: { page: 1, pageSize: 20, totalCount: total, pageCount: 2, hasMore: true } }) as unknown as CustomerDetailResponse

describe('useCustomerInvoiceHistory (AUT-2814)', () => {
  beforeEach(() => vi.mocked(fetchCustomerInvoiceHistoryPage).mockReset())

  it('drops loaded pages when the invoice total changes, so no invoice is silently lost', async () => {
    vi.mocked(fetchCustomerInvoiceHistoryPage).mockResolvedValue({
      invoices: rows(21, 14),
      invoices_meta: { page: 2, totalCount: 34, hasMore: false },
    })
    const { result, rerender } = renderHook(({ c }) => useCustomerInvoiceHistory(c), { initialProps: { c: customer('c1', 34) } })
    act(() => result.current.loadMore())
    await waitFor(() => expect(result.current.invoices).toHaveLength(34))

    rerender({ c: customer('c1', 35, [...rows(100, 1), ...rows(1, 19)]) })

    expect(result.current.invoices).toHaveLength(20)
    expect(result.current.hasMore).toBe(true)
  })

  it('does not carry loaded pages over to another customer', async () => {
    vi.mocked(fetchCustomerInvoiceHistoryPage).mockResolvedValue({
      invoices: rows(21, 14),
      invoices_meta: { page: 2, totalCount: 34, hasMore: false },
    })
    const { result, rerender } = renderHook(({ c }) => useCustomerInvoiceHistory(c), { initialProps: { c: customer('c1', 34) } })
    act(() => result.current.loadMore())
    await waitFor(() => expect(result.current.invoices).toHaveLength(34))

    rerender({ c: customer('c2', 34, rows(500, 20)) })

    expect(result.current.invoices.map((i) => i.id)).toEqual(rows(500, 20).map((i) => i.id))
  })
})
