import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { salesOrderKeys, useCreateInvoiceFromOrder } from './sales-orders'
import { fetchWithAuth } from './client'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

describe('useCreateInvoiceFromOrder partial (AUT-3373)', () => {
  it.each([
    [{ orderId: 'so-1', partial: true }, '/api/sales-orders/so-1/create-partial-invoice'],
    ['so-1', '/api/sales-orders/so-1/create-invoice'],
  ] as const)('posts %j to %s', async (request, url) => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify({ id: 'inv-1' }), { status: 201 }))
    const client = new QueryClient()
    const { result } = renderHook(() => useCreateInvoiceFromOrder(), {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    })

    await result.current.mutateAsync(request)

    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalledWith(url, { method: 'POST' }))
  })

  it('WHEN the order was split THEN the cached sales order lists are flagged outdated', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify({ id: 'inv-1' }), { status: 201 }))
    const client = new QueryClient()
    const listKey = salesOrderKeys.cursorList({})
    client.setQueryData(listKey, { pages: [] })
    const { result } = renderHook(() => useCreateInvoiceFromOrder(), {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    })

    await result.current.mutateAsync({ orderId: 'so-1', partial: true })

    await waitFor(() => expect(client.getQueryState(listKey)?.isInvalidated).toBe(true))
  })
})
