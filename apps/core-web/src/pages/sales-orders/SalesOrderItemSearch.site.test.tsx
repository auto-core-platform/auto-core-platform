import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { deSales } from '@/test/de-sales'
import { SalesOrderItemSearch } from './SalesOrderItemSearch'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const response = (status: number, data: unknown[] = []) =>
  new Response(JSON.stringify({ data, meta: { total: data.length, page: 1, pageSize: 10, pageCount: 1 } }), { status })

function openSearch(orderId?: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <SalesOrderItemSearch orderId={orderId} onPick={vi.fn()} onPickFree={vi.fn()} onPickLabor={vi.fn()} />
    </QueryClientProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
}

const requested = () => vi.mocked(fetchWithAuth).mock.calls.map(([url]) => String(url))

describe('SalesOrderItemSearch (AUT-3362)', () => {
  beforeAll(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    Element.prototype.scrollIntoView = vi.fn()
  })
  afterEach(() => {
    cleanup()
    vi.mocked(fetchWithAuth).mockReset()
  })

  it("searches a stored order at the order's site, never in the active site's inventory", async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () =>
      response(200, [{ id: 'p1', sku: 'AF-1', name: 'Luftfilter', price: 10, quantity_available: 12, default_location: 'W-01' }]),
    )
    openSearch('so-1')

    expect(await screen.findByText('AF-1')).toBeInTheDocument()
    expect(screen.getByText(/verfügbar 12/)).toBeInTheDocument()
    expect(screen.getByText(/W-01/)).toBeInTheDocument()
    expect(requested()).toEqual(['/api/sales-orders/so-1/parts'])
  })

  it('asks for the parts of a stored order only once the search is open', () => {
    const client = new QueryClient()
    render(
      <QueryClientProvider client={client}>
        <SalesOrderItemSearch orderId="so-1" onPick={vi.fn()} onPickFree={vi.fn()} onPickLabor={vi.fn()} />
      </QueryClientProvider>,
    )
    expect(requested()).toEqual([])
  })

  it('searches the active site for a new order', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => response(200))
    openSearch()

    expect(await screen.findByText(deSales.orders.create.noParts)).toBeInTheDocument()
    expect(requested()).toEqual(['/api/inventory?pageSize=10&withSuccessors=true'])
  })

  it('says that the parts did not load instead of claiming there are none', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => response(500))
    openSearch('so-1')

    expect(await screen.findByText(deSales.orders.create.partSearchFailed)).toBeInTheDocument()
  })
})
