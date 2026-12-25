import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useCounterStatus } from './counter-parts'
import { useReceiveGoods } from './purchase-orders'
import { useCancelSalesOrder, useReleaseSalesOrderPicks, useUpdateSalesOrder } from './sales-orders'

const fetchWithAuth = vi.fn()
vi.mock('./client', () => ({ fetchWithAuth: (...args: unknown[]) => fetchWithAuth(...args) }))

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })

/** The server's answer changes with the first write, as after a cancelled sales order. */
let written = false

beforeEach(() => {
  written = false
  fetchWithAuth.mockReset().mockImplementation((url: string, init?: RequestInit) => {
    if (url.startsWith('/api/counter-parts/')) {
      return Promise.resolve(json({ cancellations: written ? [{ purchaseOrderItemId: 'poi-1' }] : [] }))
    }
    if (init?.method) written = true
    return Promise.resolve(json({ id: 'so-1', items: [] }))
  })
})

function useScreen() {
  return {
    status: useCounterStatus('so-1'),
    cancel: useCancelSalesOrder(),
    update: useUpdateSalesOrder(),
    release: useReleaseSalesOrderPicks(),
    receive: useReceiveGoods(),
  }
}

type Screen = ReturnType<typeof useScreen>

describe('counter-part card on an open page (AUT-4512)', () => {
  it.each<[string, (screen: Screen) => Promise<unknown>]>([
    ['the order is cancelled', (screen) => screen.cancel.mutateAsync({ orderId: 'so-1', reason: 'x' })],
    ['a line is changed', (screen) => screen.update.mutateAsync({ id: 'so-1', data: {} as never })],
    ['picks are released', (screen) => screen.release.mutateAsync({ orderId: 'so-1' })],
    ['goods are received', (screen) => screen.receive.mutateAsync({ orderId: 'po-1', items: [] })],
  ])('WHEN %s THEN the new question shows without reopening the page', async (_name, write) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const { result } = renderHook(useScreen, { wrapper })
    await waitFor(() => expect(result.current.status.data?.cancellations).toEqual([]))

    await act(() => write(result.current))

    await waitFor(() => expect(result.current.status.data?.cancellations).toHaveLength(1))
  })
})
