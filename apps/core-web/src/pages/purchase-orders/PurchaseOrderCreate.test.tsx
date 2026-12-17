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

// Vendor beyond the first list page (AUT-2585): only reachable by id.
const farVendor = { id: 'vendor-far', name: 'Zeta Teile', email: 'z@example.com', account_number: 'K-9999', supportedBrands: [] }

describe('PurchaseOrderCreate vendor search', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.clearAllMocks()
    takeQueuedPurchaseOrderCreate()
    asMock(vendorApi.useVendors).mockReturnValue({ data: { data: vendors }, isLoading: false })
    asMock(vendorApi.useVendor).mockImplementation((id: string) => ({
      data: [...vendors, farVendor].find((vendor) => vendor.id === id),
      isLoading: false,
    }))
  })

  const renderPage = (url = '/purchase-orders/new') =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/purchase-orders/new" element={<PurchaseOrderCreate />} />
            <Route path="/purchase-orders" element={<p>order-list</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

  it('shows the vendor search directly, without brand tiles', () => {
    renderPage()
    expect(screen.getByRole('combobox', { name: 'Lieferant' })).toBeInTheDocument()
    expect(screen.getAllByRole('option')).toHaveLength(3)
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
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Alle Marken', 'Bosch', 'Fiat'])
  })

  it('picking a vendor queues no create, even after the autosave delay', async () => {
    renderPage()
    fireEvent.click(screen.getByText('Birner'))
    await new Promise((done) => setTimeout(done, 1200))

    expect(screen.queryByText('order-list')).not.toBeInTheDocument()
    expect(takeQueuedPurchaseOrderCreate()).toBeNull()
    expect(screen.getByRole('button', { name: 'Bestellung anlegen' })).toHaveFocus()
  })

  it('hands the vendor to the order list only when "Bestellung anlegen" is clicked', async () => {
    renderPage()
    fireEvent.click(screen.getByText('Birner'))
    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }))

    expect(await screen.findByText('order-list')).toBeInTheDocument()
    expect(takeQueuedPurchaseOrderCreate()).toEqual({ vendorId: 'vendor-3', vendorName: 'Birner' })
  })

  it('a preset vendor is preselected but does not hand off before the create click', async () => {
    renderPage('/purchase-orders/new?vendorId=vendor-3')
    expect(await screen.findByRole('button', { name: 'Bestellung anlegen' })).toBeEnabled()

    await new Promise((resolve) => setTimeout(resolve, 1000))

    expect(screen.queryByText('order-list')).not.toBeInTheDocument()
    expect(takeQueuedPurchaseOrderCreate()).toBeNull()
  })

  it('preselects a vendor that is not on the first list page (AUT-2585)', async () => {
    renderPage('/purchase-orders/new?vendorId=vendor-far')
    expect(await screen.findByRole('button', { name: 'Bestellung anlegen' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }))
    expect(await screen.findByText('order-list')).toBeInTheDocument()
    expect(takeQueuedPurchaseOrderCreate()).toEqual({ vendorId: 'vendor-far', vendorName: 'Zeta Teile' })
  })

  it('an unknown vendorId preselects nothing (AUT-2585)', async () => {
    renderPage('/purchase-orders/new?vendorId=foreign')
    expect(await screen.findByRole('button', { name: 'Bestellung anlegen' })).toBeDisabled()
  })
})
