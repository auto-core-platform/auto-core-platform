import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { inventoryKeys } from './inventory'
import { useCreateDirectReceipt } from './direct-receipt'
import { purchasePartCostKeys } from './purchase-part-costs'
import { useVendorArticleMutations } from './vendor-articles'
import { vendorKeys } from './vendor-keys'
import { useCreateDraftInvoice, useIssueInvoice, useUpdateInvoiceDiscount } from './invoices'
import { useReceiveGoods } from './purchase-orders'
import { purchaseInvoiceKeys } from './usePurchaseInvoices'
import {
  invoiceKeys,
  useFinalizeInvoice,
  useUpdateInvoice,
} from './sales'
import { useCreateInvoiceFromOrder } from './sales-orders'
import { workshopKeys } from './workshop'

const mocks = vi.hoisted(() => ({
  fetchWithAuth: vi.fn(),
}))

vi.mock('./client', () => ({
  fetchWithAuth: mocks.fetchWithAuth,
}))

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
}

function createWrapper(queryClient: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

function jsonOk(body: unknown) {
  return {
    ok: true,
    json: vi.fn().mockResolvedValue(body),
  }
}

describe('query-key factory invalidation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('refreshes the invoice list after create-from-order', async () => {
    const queryClient = createQueryClient()
    queryClient.setQueryData(invoiceKeys.all, [{ id: 'inv-0', status: 'DRAFT' }])
    queryClient.setQueryData(['sales-orders', 'detail', 'so-1'], { id: 'so-1' })
    mocks.fetchWithAuth.mockResolvedValue(jsonOk({ id: 'inv-1', status: 'DRAFT' }))

    const { result } = renderHook(() => useCreateInvoiceFromOrder(), {
      wrapper: createWrapper(queryClient),
    })

    await result.current.mutateAsync('so-1')

    await waitFor(() => {
      expect(queryClient.getQueryState(invoiceKeys.all)?.isInvalidated).toBe(true)
    })
  })

  it('writes the updated invoice into the detail cache and refreshes the list', async () => {
    const queryClient = createQueryClient()
    queryClient.setQueryData(invoiceKeys.all, [{ id: 'inv-1', status: 'DRAFT' }])
    queryClient.setQueryData(invoiceKeys.detail('inv-1'), { id: 'inv-1', status: 'DRAFT' })

    const updatedInvoice = { id: 'inv-1', status: 'DRAFT', notes: 'Updated' }
    mocks.fetchWithAuth.mockResolvedValue(jsonOk(updatedInvoice))

    const { result } = renderHook(() => useUpdateInvoice(), { wrapper: createWrapper(queryClient) })

    await result.current.mutateAsync({
      id: 'inv-1',
      payload: {
        customerId: 'cust-1',
        items: [{ description: 'Labor', quantity: 1, unitPrice: 80, taxRate: 0.2 }],
      },
    })

    await waitFor(() => {
      expect(queryClient.getQueryData(invoiceKeys.detail('inv-1'))).toEqual(updatedInvoice)
      expect(queryClient.getQueryState(invoiceKeys.all)?.isInvalidated).toBe(true)
    })
  })

  it('writes the finalized invoice into the detail cache and refreshes the list', async () => {
    const queryClient = createQueryClient()
    queryClient.setQueryData(invoiceKeys.all, [{ id: 'inv-1', status: 'DRAFT' }])
    queryClient.setQueryData(invoiceKeys.detail('inv-1'), { id: 'inv-1', status: 'DRAFT' })

    const finalizedInvoice = {
      id: 'inv-1',
      status: 'FINALIZED',
      invoice_number: 'RE-2026-0001',
    }
    mocks.fetchWithAuth.mockResolvedValue(jsonOk(finalizedInvoice))

    const { result } = renderHook(() => useFinalizeInvoice(), { wrapper: createWrapper(queryClient) })

    await result.current.mutateAsync('inv-1')

    expect(mocks.fetchWithAuth).toHaveBeenCalledWith('/api/sales/invoices/inv-1/finalize', { method: 'PUT' })
    await waitFor(() => {
      expect(queryClient.getQueryData(invoiceKeys.detail('inv-1'))).toEqual(finalizedInvoice)
      expect(queryClient.getQueryState(invoiceKeys.all)?.isInvalidated).toBe(true)
    })
  })

  it('refreshes workshop order list and detail after creating a draft invoice', async () => {
    const queryClient = createQueryClient()
    queryClient.setQueryData(invoiceKeys.all, [])
    queryClient.setQueryData(workshopKeys.orders(), { data: [] })
    queryClient.setQueryData(workshopKeys.order('wo-1'), { id: 'wo-1' })
    mocks.fetchWithAuth.mockResolvedValue(jsonOk({ id: 'inv-1', workshop_order_id: 'wo-1' }))

    const { result } = renderHook(() => useCreateDraftInvoice(), { wrapper: createWrapper(queryClient) })

    await result.current.mutateAsync('wo-1')

    await waitFor(() => {
      expect(queryClient.getQueryState(invoiceKeys.all)?.isInvalidated).toBe(true)
      expect(queryClient.getQueryState(workshopKeys.orders())?.isInvalidated).toBe(true)
      expect(queryClient.getQueryState(workshopKeys.order('wo-1'))?.isInvalidated).toBe(true)
    })
  })

  it('writes the issued invoice into the invoice cache and refreshes the workshop order screens', async () => {
    const queryClient = createQueryClient()
    queryClient.setQueryData(invoiceKeys.all, [{ id: 'inv-1', status: 'DRAFT' }])
    queryClient.setQueryData(invoiceKeys.detail('inv-1'), { id: 'inv-1', status: 'DRAFT' })
    queryClient.setQueryData(workshopKeys.orders(), { data: [] })
    queryClient.setQueryData(workshopKeys.order('wo-1'), { id: 'wo-1' })

    const issuedInvoice = { id: 'inv-1', status: 'ISSUED', workshop_order_id: 'wo-1' }
    mocks.fetchWithAuth.mockResolvedValue(jsonOk(issuedInvoice))

    const { result } = renderHook(() => useIssueInvoice(), { wrapper: createWrapper(queryClient) })

    await result.current.mutateAsync('inv-1')

    expect(mocks.fetchWithAuth).toHaveBeenCalledWith('/api/invoices/inv-1/issue', { method: 'PATCH' })
    await waitFor(() => {
      expect(queryClient.getQueryData(invoiceKeys.detail('inv-1'))).toEqual(issuedInvoice)
      expect(queryClient.getQueryState(invoiceKeys.all)?.isInvalidated).toBe(true)
      expect(queryClient.getQueryState(workshopKeys.orders())?.isInvalidated).toBe(true)
      expect(queryClient.getQueryState(workshopKeys.order('wo-1'))?.isInvalidated).toBe(true)
    })
  })

  it('posts the owner override when issuing a blocked customer invoice', async () => {
    const queryClient = createQueryClient()
    mocks.fetchWithAuth.mockResolvedValue(jsonOk({ id: 'inv-1', status: 'ISSUED' }))

    const { result } = renderHook(() => useIssueInvoice(), { wrapper: createWrapper(queryClient) })
    await result.current.mutateAsync({
      invoiceId: 'inv-1',
      overrideCustomerBlock: true,
      blockOverrideReason: 'Anzahlung eingegangen',
    })

    expect(mocks.fetchWithAuth).toHaveBeenCalledWith('/api/invoices/inv-1/issue', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        overrideCustomerBlock: true,
        blockOverrideReason: 'Anzahlung eingegangen',
      }),
    })
  })

  it('puts the owner override as application/json when finalising a blocked customer invoice', async () => {
    const queryClient = createQueryClient()
    mocks.fetchWithAuth.mockResolvedValue(jsonOk({ id: 'inv-1', status: 'FINAL' }))

    const { result } = renderHook(() => useFinalizeInvoice(), { wrapper: createWrapper(queryClient) })
    await result.current.mutateAsync({
      invoiceId: 'inv-1',
      overrideCustomerBlock: true,
      blockOverrideReason: 'Anzahlung eingegangen',
    })

    expect(mocks.fetchWithAuth).toHaveBeenCalledWith('/api/sales/invoices/inv-1/finalize', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        overrideCustomerBlock: true,
        blockOverrideReason: 'Anzahlung eingegangen',
      }),
    })
  })

  it('writes discount updates into the invoice detail cache', async () => {
    const queryClient = createQueryClient()
    const updatedInvoice = { id: 'inv-1', global_discount_value: 10 }
    mocks.fetchWithAuth.mockResolvedValue(jsonOk(updatedInvoice))

    const { result } = renderHook(() => useUpdateInvoiceDiscount(), { wrapper: createWrapper(queryClient) })

    await result.current.mutateAsync({
      invoiceId: 'inv-1',
      payload: { globalDiscountValue: 10 },
    })

    await waitFor(() => {
      expect(mocks.fetchWithAuth).toHaveBeenCalledWith(
        '/api/invoices/inv-1/discounts',
        expect.objectContaining({ method: 'PATCH' }),
      )
      expect(queryClient.getQueryData(invoiceKeys.detail('inv-1'))).toEqual(updatedInvoice)
    })
  })

  it.each([
    {
      name: 'inventory lists',
      key: inventoryKeys.list({ page: 1 }),
      data: { data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 1 } },
    },
    { name: 'unbilled receipts', key: purchaseInvoiceKeys.unbilled('vendor-1'), data: [] },
    { name: 'supplier articles', key: vendorKeys.articles('vendor-1'), data: [] },
    { name: 'order line supplier hints', key: [...vendorKeys.articles('vendor-1'), 'part-1'], data: [] },
    { name: 'part costs', key: purchasePartCostKeys.list('order', 'part-1'), data: [] },
  ])('refreshes $name after receiving PO goods', async ({ key, data }) => {
    const queryClient = createQueryClient()
    queryClient.setQueryData(key, data)
    mocks.fetchWithAuth.mockResolvedValue(jsonOk({ id: 'po-1' }))

    const { result } = renderHook(() => useReceiveGoods(), { wrapper: createWrapper(queryClient) })

    await result.current.mutateAsync({
      orderId: 'po-1',
      items: [{ itemId: 'item-1', quantity: 2 }],
    })

    await waitFor(() => {
      expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true)
    })
  })

  const priceCaches = [
    { name: 'supplier articles', key: vendorKeys.articles('vendor-1'), data: [] },
    { name: 'inventory lists', key: inventoryKeys.list({ page: 1 }), data: { data: [] } },
    { name: 'part costs', key: purchasePartCostKeys.list('order', 'part-1'), data: [] },
  ]

  it.each(priceCaches)('refreshes $name after a direct receipt', async ({ key, data }) => {
    const queryClient = createQueryClient()
    queryClient.setQueryData(key, data)
    mocks.fetchWithAuth.mockResolvedValue(jsonOk({ orders: [] }))

    const { result } = renderHook(() => useCreateDirectReceipt(), { wrapper: createWrapper(queryClient) })

    await result.current.mutateAsync({
      payload: { vendorId: 'vendor-1', deliveryNoteNumber: 'LS-1', receivedOn: '2020-03-04', lines: [] },
      idempotencyKey: 'key-1',
    })

    await waitFor(() => {
      expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true)
    })
  })

  it.each(priceCaches)('refreshes $name after a supplier article is changed by hand', async ({ key, data }) => {
    const queryClient = createQueryClient()
    queryClient.setQueryData(key, data)
    mocks.fetchWithAuth.mockResolvedValue(jsonOk({}))

    const { result } = renderHook(() => useVendorArticleMutations('vendor-1'), { wrapper: createWrapper(queryClient) })

    await result.current.update.mutateAsync({ id: 'link-1', body: { lastCost: 12.5 } })

    await waitFor(() => {
      expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true)
    })
  })
})
