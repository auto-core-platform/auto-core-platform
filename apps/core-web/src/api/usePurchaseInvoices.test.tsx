import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import {
  useCancelPurchaseInvoicePayment,
  useDeletePurchaseInvoice,
  usePayPurchaseInvoice,
} from './usePurchaseInvoices'
import { fetchWithAuth } from './client'

vi.mock('./client', () => ({
  fetchWithAuth: vi.fn(),
}))

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
}

function createWrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
}

function createJsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    json: async () => body,
  } as Response
}

describe('useDeletePurchaseInvoice', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('uses translated fallback instead of raw backend message when delete is rejected', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(
      createJsonResponse({ message: 'Invoice not found or no longer in DRAFT status' }, false),
    )

    const queryClient = createQueryClient()
    const wrapper = createWrapper(queryClient)
    const { result } = renderHook(() => useDeletePurchaseInvoice(), { wrapper })

    await expect(result.current.mutateAsync('bill-1')).rejects.toThrow(
      'Eingangsrechnung konnte nicht gelöscht werden',
    )
  })
})

describe('purchase bill payment mutations', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('sends the payment as JSON so the API reads amount and date', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(createJsonResponse({ id: 'bill-1' }))
    const { result } = renderHook(() => usePayPurchaseInvoice(), { wrapper: createWrapper(createQueryClient()) })

    await result.current.mutateAsync({ id: 'bill-1', payload: { amount: 200, paidAt: '2026-12-06' } })

    const init = vi.mocked(fetchWithAuth).mock.calls[0][1]
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(String(init?.body))).toEqual({ amount: 200, paidAt: '2026-12-06' })
  })

  it('sends the cancel reason as JSON', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(createJsonResponse({ id: 'bill-1' }))
    const { result } = renderHook(() => useCancelPurchaseInvoicePayment(), { wrapper: createWrapper(createQueryClient()) })

    await result.current.mutateAsync({ id: 'bill-1', paymentId: 'pay-1', reason: 'Doppelt erfasst' })

    const init = vi.mocked(fetchWithAuth).mock.calls[0][1]
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(String(init?.body))).toEqual({ reason: 'Doppelt erfasst' })
  })
})
