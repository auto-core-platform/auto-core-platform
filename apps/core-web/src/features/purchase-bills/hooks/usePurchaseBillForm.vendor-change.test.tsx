import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { PurchaseInvoice } from '@/api/types'
import { usePurchaseBillForm } from './usePurchaseBillForm'

const updateMock = vi.hoisted(() => vi.fn())
const postMock = vi.hoisted(() => vi.fn())
const vendors = vi.hoisted(
  () =>
    ({
      a: { id: 'a', skonto_days: 14, skonto_percent: '3.00' },
      b: { id: 'b', skonto_days: 7, skonto_percent: '2.00' },
      c: { id: 'c' },
    }) as Record<string, { id: string; skonto_days?: number; skonto_percent?: string }>,
)

vi.mock('@/api/vendors', async () => {
  const { useQuery } = await import('@tanstack/react-query')
  // the fetch takes a tick, like the network: right after a change the form has no terms of the new supplier
  const vendorDetailQuery = (id: string) => ({
    queryKey: ['vendor', id],
    queryFn: () => new Promise((resolve) => setTimeout(() => resolve(vendors[id] ?? null), 20)),
  })
  return {
    vendorDetailQuery,
    useVendor: (id: string) => useQuery({ ...vendorDetailQuery(id), enabled: !!id }),
  }
})
vi.mock('@/api/inventory', () => ({ useInventory: () => ({ data: { data: [] }, isFetching: false }) }))
vi.mock('./usePurchaseTaxPolicy', () => ({ usePurchaseTaxPolicy: () => undefined }))
vi.mock('@/api/usePurchaseInvoices', () => ({
  useUnbilledReceipts: () => ({ data: [], isLoading: false }),
  useCreatePurchaseInvoice: () => ({ mutateAsync: vi.fn() }),
  useUpdatePurchaseInvoice: () => ({ mutateAsync: updateMock }),
  usePostPurchaseInvoice: () => ({ mutateAsync: postMock }),
  useDeletePurchaseInvoiceLine: () => ({ mutateAsync: vi.fn() }),
  useReturnPurchaseInvoice: () => ({ mutateAsync: vi.fn() }),
}))

const draft = {
  id: 'bill-1',
  vendor_id: 'a',
  vendor_invoice_number: 'ER-1',
  invoice_date: '2026-12-08',
  due_date: '2027-01-07',
  status: 'DRAFT',
  total_amount: '1200.00',
  skonto_percent: '3.00',
  skonto_deadline: '2026-12-22T00:00:00.000Z',
  lines: [],
} as unknown as PurchaseInvoice

function renderForm() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = renderHook(() => usePurchaseBillForm({ initialData: draft, onSuccess: vi.fn(), onCancel: vi.fn() }), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  })
  return { ...view, client }
}

describe('usePurchaseBillForm supplier change (AUT-3255)', () => {
  it.each([
    ['other terms', 'b', { skontoPercent: 2, skontoDeadline: '2026-12-15' }],
    ['no Skonto', 'c', { skontoPercent: null, skontoDeadline: null }],
  ])('saves the Skonto of the new supplier with %s, not of the previous one', async (_case, vendorId, expected) => {
    updateMock.mockReset().mockResolvedValue(undefined)
    const { result, client } = renderForm()
    // the previous supplier is loaded: its terms are what a stale save would use
    await waitFor(() => expect(client.getQueryData(['vendor', 'a'])).toBeDefined())
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))

    act(() => result.current.applyVendorChange(vendorId))

    await waitFor(() => expect(updateMock).toHaveBeenCalled())
    expect(updateMock).toHaveBeenCalledTimes(1)
    expect(updateMock.mock.calls[0][0].payload).toMatchObject({ vendorId, ...expected })
    await waitFor(() => expect(result.current.skonto?.percent ?? null).toBe(expected.skontoPercent))
  })
})
