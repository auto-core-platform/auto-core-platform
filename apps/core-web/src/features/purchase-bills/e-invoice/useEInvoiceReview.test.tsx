import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import type { SupplierEInvoiceDetail } from '@/api/supplier-e-invoices'
import { attachableBill, receipt } from './receipt.fixture'
import { useEInvoiceReview } from './useEInvoiceReview'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const request = vi.mocked(fetchWithAuth)
const postedUrls = () => request.mock.calls.filter(([, init]) => init?.method === 'POST').map(([url]) => String(url))

function renderReview() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </MemoryRouter>
  )
  return renderHook(() => useEInvoiceReview('receipt-1'), { wrapper })
}

describe('sending a step of the e-invoice review (AUT-4302)', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each<['createDraft' | 'attach', string, Partial<SupplierEInvoiceDetail>]>([
    ['createDraft', 'draft', { draftConfirmations: ['PREPAID_AMOUNT'] }],
    ['attach', 'attach', { existingBill: attachableBill, attachConfirmations: ['PREPAID_AMOUNT'] }],
  ])('WHEN %s runs with an open confirmation or twice THEN only one confirmed request is sent', async (step, path, change) => {
    // The request never ends, so the step stays pending.
    request.mockImplementation((_url, init) =>
      init?.method === 'POST'
        ? new Promise<Response>(() => {})
        : Promise.resolve(new Response(JSON.stringify(receipt(change)))),
    )
    const { result } = renderReview()
    await waitFor(() => expect(result.current.blockedReason).not.toBeNull())

    // Not sent: the call returns at once.
    await act(() => result.current[step]())
    expect(postedUrls()).toEqual([])

    act(() => result.current.setConfirmation('PREPAID_AMOUNT', true))
    act(() => void result.current[step]())
    await waitFor(() => expect(result.current.isPending).toBe(true))
    await act(() => result.current[step]())

    expect(postedUrls()).toEqual([`/api/supplier-e-invoices/receipt-1/${path}`])
  })
})
