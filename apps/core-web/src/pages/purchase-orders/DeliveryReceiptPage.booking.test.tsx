import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import DeliveryReceiptPage from './DeliveryReceiptPage'

registerGermanUiForTests()

const server = vi.hoisted(() => ({ booked: false }))
vi.mock('@/api/client', () => ({
  fetchWithAuth: vi.fn(async (url: string, init?: RequestInit) => {
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
    if (init?.method === 'POST') {
      server.booked = true
      return json({ orders: [] })
    }
    if (url.endsWith('/vendors')) return json([{ id: 'v1', name: 'Nordstern', openOrders: 1 }])
    const item = { id: 'i1', catalog_item_id: 'c1', catalog_item: { sku: 'AAA-1', name: 'Teil' }, quantity: 1, quantity_received: 0, unit_cost: '1.00' }
    return json({
      orders: server.booked ? [] : [{ id: 'po-1', order_number: 'PO-2026-0001', createdAt: '2026-01-05T09:00:00.000Z', items: [item] }],
      targets: { warehouses: [], bins: [] },
    })
  }),
}))
vi.mock('@/api/locations', () => ({ useLocations: () => ({ data: [], isLoading: false }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

afterEach(cleanup)

describe('AUT-3300: Lieferung einbuchen, last open line', () => {
  it('WHEN the delivery completes the open orders THEN it is confirmed although the form is gone', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/purchase-orders/delivery?vendorId=v1']}>
          <DeliveryReceiptPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: deFinance.purchaseOrders.detail.receiveDialog.receiveAll }))
    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.confirmReceipt }))

    expect(await screen.findByText(deFinance.purchaseOrders.incoming.empty)).toBeInTheDocument()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(deFinance.purchaseOrders.incoming.booked))
  })
})
