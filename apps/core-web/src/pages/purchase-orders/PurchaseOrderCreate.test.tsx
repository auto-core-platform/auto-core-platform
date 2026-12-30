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

  it.each([
    ['Mahel', 'Mahle Filter'],
    ['filter mahle', 'Mahle Filter'],
    ['K 2002', 'Mahle Filter'],
    ['k2002', 'Mahle Filter'],
    ['Birnr', 'Birner'],
    ['fiat', 'Mahle Filter'],
  ])('AUT-3296: searching "%s" leaves only %s', (query, name) => {
    renderPage()
    fireEvent.change(screen.getByRole('combobox', { name: 'Lieferant' }), { target: { value: query } })
    const rows = screen.getAllByRole('option')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveTextContent(name)
  })

  it('AUT-3296: a search without a match says so', () => {
    renderPage()
    fireEvent.change(screen.getByRole('combobox', { name: 'Lieferant' }), { target: { value: 'K-2003' } })
    expect(screen.queryAllByRole('option')).toHaveLength(0)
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
    const brandFilter = screen.getByRole('combobox', { name: 'Marke filtern' })
    fireEvent.click(brandFilter)
    // Only the options of the brand list: the vendor rows on the page are options too.
    const brandList = document.getElementById(brandFilter.getAttribute('aria-controls')!)!
    expect(within(brandList).getAllByRole('option').map((option) => option.textContent)).toEqual(['Alle Marken', 'Bosch', 'Fiat'])
  })

  it('AUT-4351: the brand filter keeps a supplier without brands, it may supply every brand', () => {
    renderPage()
    fireEvent.click(screen.getByRole('combobox', { name: 'Marke filtern' }))
    fireEvent.click(screen.getByRole('option', { name: 'Fiat' }))
    expect(screen.getByText('Birner')).toBeInTheDocument()
    expect(screen.getByText('Mahle Filter')).toBeInTheDocument()
    expect(screen.queryByText('Bosch Automotive')).not.toBeInTheDocument()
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

  describe('with a vendor from the vendor file (AUT-3704)', () => {
    const search = () => screen.getByRole('combobox', { name: 'Lieferant' })
    const marked = () => screen.getAllByRole('option').filter((row) => row.getAttribute('data-selected') === 'true')
    const enter = () => fireEvent.keyDown(search(), { key: 'Enter' })
    const open = async () => {
      renderPage('/purchase-orders/new?vendorId=vendor-3')
      await screen.findByRole('button', { name: 'Bestellung anlegen' })
    }
    const createdFor = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }))
      await screen.findByText('order-list')
      return takeQueuedPurchaseOrderCreate()?.vendorId
    }

    it('marks only that vendor and names it above the create button', async () => {
      await open()
      expect(marked()).toHaveLength(1)
      expect(marked()[0]).toHaveTextContent('Birner')
      expect(screen.getByTestId('po-create-vendor')).toHaveTextContent('Lieferant: Birner')
    })

    it('marks the "recently used" row once when the vendor is listed twice', async () => {
      window.localStorage.setItem('purchase-order-recent-vendors', JSON.stringify(['vendor-3']))
      await open()
      expect(marked()).toEqual([screen.getAllByRole('option')[0]])
    })

    it('Enter without a search text keeps the preselection, even with the pointer on another row', async () => {
      await open()
      fireEvent.pointerMove(screen.getByText('Bosch Automotive'))
      enter()
      expect(await createdFor()).toBe('vendor-3')
    })

    it('marks the vendor again after the search is cleared', async () => {
      await open()
      fireEvent.change(search(), { target: { value: 'Mahle' } })
      expect(marked()[0]).toHaveTextContent('Mahle Filter')
      fireEvent.change(search(), { target: { value: '' } })
      expect(marked()).toHaveLength(1)
      expect(marked()[0]).toHaveTextContent('Birner')
      enter()
      expect(await createdFor()).toBe('vendor-3')
    })

    it('Enter with a search text still picks the match', async () => {
      await open()
      fireEvent.change(search(), { target: { value: 'Mahle' } })
      enter()
      expect(await createdFor()).toBe('vendor-2')
    })

    it('Enter after an arrow key still picks the row moved to', async () => {
      await open()
      fireEvent.keyDown(search(), { key: 'ArrowUp' })
      enter()
      expect(await createdFor()).toBe('vendor-2')
    })
  })
})
