import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { onlineManager, QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SalesOrderDetail from './SalesOrderDetail'
import { accessForRole } from '@/access/test-access'
import { createAppQueryClient } from '@/api/query-client'
import { salesOrderDetailQueryOptions, salesOrderKeys } from '@/api/sales-orders'
import { deSales } from '@/test/de-sales'
import deCommon from '../../../../../locales/de/common.json' with { type: 'json' }
import deErrors from '../../../../../locales/de/errors.json' with { type: 'json' }

/** Answers of `GET /api/sales-orders/so-1`; every other request stays open. */
const orderRequest = vi.hoisted(() => vi.fn<() => Promise<Response>>())
vi.mock('@/api/client', async (original) => ({
  ...(await original<typeof import('@/api/client')>()),
  fetchWithAuth: (input: RequestInfo | URL, init?: RequestInit) =>
    !init?.method && String(input).endsWith('/api/sales-orders/so-1') ? orderRequest() : new Promise<Response>(() => {}),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

const order = {
  id: 'so-1',
  order_number: 'SO-2026-0001',
  status: 'DRAFT',
  createdAt: '2026-09-21T00:00:00.000Z',
  notes: null,
  customer: { id: 'cust-1', type: 'PRIVATE', first_name: 'Test', last_name: 'Customer' },
  items: [{ id: 'line-1', description: 'Ölfilter', quantity: '1', unit_price: '18.00', total: '18.00', tax_rate: 20, picked_quantity: '0' }],
  invoice: null,
}

const answer = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status }))
const failure = (status: number) => answer(status, { statusCode: status, code: `HTTP_${status}`, message: 'diagnostic' })

function open(client: QueryClient = createAppQueryClient()): QueryClient {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/sales-orders/so-1']}>
        <Routes>
          <Route path="/sales-orders/:id" element={<SalesOrderDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return client
}

/** The one automatic retry of the app waits a second. */
const afterRetry = { timeout: 3000 }
const retryButton = () => screen.queryByRole('button', { name: deCommon.recordPage.retry })
const backLink = () => screen.getByRole('link', { name: deSales.orders.detail.backAria })

describe('SalesOrderDetail when the order does not load', () => {
  beforeEach(() => orderRequest.mockReset())
  afterEach(() => {
    cleanup()
    onlineManager.setOnline(true)
  })

  it('says "not found" for a 404 and leads back to the list, without a second try', async () => {
    orderRequest.mockImplementation(() => failure(404))
    open()

    expect(await screen.findByText(deSales.orders.detail.notFound)).toBeInTheDocument()
    expect(backLink()).toHaveAttribute('href', '/sales-orders')
    expect(retryButton()).toBeNull()
  })

  it.each([
    ['a server error', () => failure(500)],
    ['no network', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('says the order could not be loaded after %s, and a second try shows it', async (_name, respond) => {
    orderRequest.mockImplementation(respond)
    open()

    expect(await screen.findByText(deSales.orders.detail.loadFailed, undefined, afterRetry)).toBeInTheDocument()
    expect(screen.queryByText(deSales.orders.detail.notFound)).toBeNull()
    expect(backLink()).toHaveAttribute('href', '/sales-orders')

    orderRequest.mockImplementation(() => answer(200, order))
    fireEvent.click(retryButton()!)

    expect(await screen.findByRole('heading', { name: order.order_number })).toBeInTheDocument()
  })

  it.each([
    ['the page is opened', () => {}],
    // What the list does on hover or press: the page joins this request.
    ['the list has started its prefetch', (client: QueryClient) => void client.prefetchQuery(salesOrderDetailQueryOptions(order.id))],
  ])('says the order could not be loaded when the browser is offline and %s, and a second try shows it', async (_name, before) => {
    onlineManager.setOnline(false)
    orderRequest.mockImplementation(() => Promise.reject(new TypeError('Failed to fetch')))
    const client = createAppQueryClient()
    before(client)
    open(client)

    expect(await screen.findByText(deSales.orders.detail.loadFailed, undefined, afterRetry)).toBeInTheDocument()
    expect(screen.queryByText(deSales.orders.detail.notFound)).toBeNull()
    expect(backLink()).toHaveAttribute('href', '/sales-orders')

    orderRequest.mockImplementation(() => answer(200, order))
    fireEvent.click(retryButton()!)

    expect(await screen.findByRole('heading', { name: order.order_number })).toBeInTheDocument()
  })

  it('shows the message of the API for a 403', async () => {
    orderRequest.mockImplementation(() => failure(403))
    open()

    expect(await screen.findByText(deErrors.codes.HTTP_403)).toBeInTheDocument()
    expect(backLink()).toBeInTheDocument()
  })

  it('keeps the open order and the typed input when a later refresh fails', async () => {
    orderRequest.mockImplementation(() => answer(200, order))
    const client = open()
    const quantity = await screen.findByDisplayValue('1')
    fireEvent.change(quantity, { target: { value: '7' } })

    orderRequest.mockImplementation(() => failure(500))
    await client.refetchQueries({ queryKey: salesOrderKeys.detail(order.id) })

    expect(client.getQueryState(salesOrderKeys.detail(order.id))?.status).toBe('error')
    expect(screen.getByRole('heading', { name: order.order_number })).toBeInTheDocument()
    expect(quantity).toBeInTheDocument()
    expect(quantity).toHaveValue('7')
    expect(screen.queryByText(deSales.orders.detail.loadFailed)).toBeNull()
  })
})
