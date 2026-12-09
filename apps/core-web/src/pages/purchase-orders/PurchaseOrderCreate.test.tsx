import { render, screen, fireEvent, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PurchaseOrderCreate from './PurchaseOrderCreate'
import * as vendorApi from '@/api/vendors'
import { takeQueuedPurchaseOrderCreate } from './usePurchaseOrderPendingCreate'

vi.mock('@/api/vendors')
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

const bosch = { id: 1, name: 'Bosch', isVehicleMake: false, isPartManufacturer: true, logoUrl: null }
const fiat = { id: 2, name: 'Fiat', isVehicleMake: true, isPartManufacturer: false, logoUrl: null }
const vendors = [
  { id: 'vendor-1', name: 'Bosch Automotive', email: 'b@example.com', account_number: 'K-1001', supportedBrands: [bosch] },
  { id: 'vendor-2', name: 'Mahle Filter', email: 'm@example.com', account_number: 'K-2002', supportedBrands: [bosch, fiat] },
  { id: 'vendor-3', name: 'Birner', email: 'bi@example.com', account_number: 'K-3003', supportedBrands: [] },
]

describe('PurchaseOrderCreate vendor search', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.clearAllMocks()
    takeQueuedPurchaseOrderCreate()
    asMock(vendorApi.useVendors).mockReturnValue({ data: { data: vendors }, isLoading: false })
  })

  const renderPage = () =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/purchase-orders/new']}>
          <Routes>
            <Route path="/purchase-orders/new" element={<PurchaseOrderCreate />} />
            <Route path="/purchase-orders" element={<p>order-list</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

  const search = (text: string) =>
    fireEvent.change(screen.getByRole('combobox', { name: 'Lieferant' }), { target: { value: text } })

  it('shows the vendor search directly, without brand tiles', () => {
    renderPage()
    expect(screen.getByRole('combobox', { name: 'Lieferant' })).toBeInTheDocument()
    expect(screen.getAllByRole('option')).toHaveLength(3)
  })

  it.each([
    ['name', 'Mahle', 'Mahle Filter'],
    ['account number', 'K-3003', 'Birner'],
    ['brand', 'Fiat', 'Mahle Filter'],
  ])('finds a vendor by %s and creates it on Enter', async (_label, term, expected) => {
    renderPage()
    search(term)
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(1)
    expect(options[0]).toHaveTextContent(expected)

    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Lieferant' }), { key: 'Enter' })

    expect(await screen.findByText('order-list')).toBeInTheDocument()
    expect(takeQueuedPurchaseOrderCreate()?.vendorName).toBe(expected)
  })

  it('shows an empty state when nothing matches', () => {
    renderPage()
    search('zzzz')
    expect(screen.getByText('Kein Lieferant gefunden.')).toBeInTheDocument()
  })

  it('lists recently used vendors first', () => {
    window.localStorage.setItem('purchase-order-recent-vendors', JSON.stringify(['vendor-3']))
    renderPage()
    const recent = screen.getByRole('group', { name: 'Zuletzt genutzt' })
    expect(within(recent).getByText('Birner')).toBeInTheDocument()
    expect(screen.getAllByRole('option')[0]).toHaveTextContent('Birner')
  })

  it('offers only brands that have vendors as filter', () => {
    renderPage()
    fireEvent.click(screen.getByRole('combobox', { name: 'Marke filtern' }))
    expect(screen.getByRole('option', { name: 'Fiat' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Bosch' })).toBeInTheDocument()
  })

  it('shows an empty message when there are no vendors', () => {
    asMock(vendorApi.useVendors).mockReturnValue({ data: { data: [] }, isLoading: false })
    renderPage()
    expect(screen.getByText('Keine Lieferanten angelegt.')).toBeInTheDocument()
  })
})
