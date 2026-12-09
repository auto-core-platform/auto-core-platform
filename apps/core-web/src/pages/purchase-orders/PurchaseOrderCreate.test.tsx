import { render, screen, fireEvent } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PurchaseOrderCreate from './PurchaseOrderCreate'
import * as vendorApi from '@/api/vendors'
import * as brandApi from '@/api/brands'
import { takeQueuedPurchaseOrderCreate } from './usePurchaseOrderPendingCreate'

vi.mock('@/api/vendors')
vi.mock('@/api/brands')
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

const brand = { id: 1, name: 'Bosch', isVehicleMake: false, isPartManufacturer: true, logoUrl: null }
const vendor = {
  id: 'vendor-1',
  name: 'Bosch Automotive',
  email: 'bosch@example.com',
  supportedBrands: [brand],
}

describe('PurchaseOrderCreate explicit create', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    vi.clearAllMocks()
    asMock(brandApi.useBrands).mockReturnValue({ data: [brand], isLoading: false })
    asMock(vendorApi.useVendors).mockReturnValue({
      data: { data: [vendor] },
      isLoading: false,
    })
  })

  const renderPage = (url = '/purchase-orders/new') =>
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/purchase-orders/new" element={<PurchaseOrderCreate />} />
            <Route path="/purchase-orders" element={<p>order-list</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

  it('selecting a vendor queues no create, even after the autosave delay', async () => {
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Bosch' }))
    fireEvent.click(screen.getByText('Bosch Automotive'))
    await new Promise((done) => setTimeout(done, 1200))

    expect(screen.queryByText('order-list')).not.toBeInTheDocument()
    expect(takeQueuedPurchaseOrderCreate()).toBeNull()
  })

  it('Back after the vendor pick leaves no queued order', async () => {
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Bosch' }))
    fireEvent.click(screen.getByText('Bosch Automotive'))
    fireEvent.click(screen.getByRole('button', { name: 'Zurück' }))
    await new Promise((done) => setTimeout(done, 1200))

    expect(screen.queryByText('order-list')).not.toBeInTheDocument()
    expect(takeQueuedPurchaseOrderCreate()).toBeNull()
  })

  it('hands the vendor to the order list only when "Bestellung anlegen" is clicked', async () => {
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Bosch' }))
    fireEvent.click(screen.getByText('Bosch Automotive'))
    fireEvent.click(screen.getByRole('button', { name: /Bestellung anlegen/ }))

    expect(await screen.findByText('order-list')).toBeInTheDocument()
    expect(takeQueuedPurchaseOrderCreate()).toEqual({
      vendorId: 'vendor-1',
      vendorName: 'Bosch Automotive',
    })
  })

  it('a preset vendor does not auto-hand off before the create click', async () => {
    renderPage('/purchase-orders/new?vendorId=vendor-1')
    expect(await screen.findByRole('button', { name: /Bosch Automotive/ })).toHaveAttribute('aria-pressed', 'true')

    await new Promise((resolve) => setTimeout(resolve, 1000))

    expect(screen.queryByText('order-list')).not.toBeInTheDocument()
    expect(takeQueuedPurchaseOrderCreate()).toBeNull()
  })
})
