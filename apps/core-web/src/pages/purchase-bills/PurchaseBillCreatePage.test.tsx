import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PurchaseBillCreatePage from './PurchaseBillCreatePage'
import * as vendorApi from '@/api/vendors'

vi.mock('@/api/vendors')
vi.mock('@/api/usePurchaseInvoices', () => ({ usePurchaseInvoice: () => ({ data: undefined }) }))
vi.mock('@/components/purchase-bills/PurchaseBillForm', () => ({
  PurchaseBillForm: ({ initialVendorId, initialReceiptId }: { initialVendorId?: string; initialReceiptId?: string }) => (
    <>
      <p data-testid="form-vendor">{initialVendorId || 'empty'}</p>
      <p data-testid="form-receipt">{initialReceiptId || 'none'}</p>
    </>
  ),
}))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

const vendors = [{ id: 'vendor-1', name: 'Bosch Parts Direct' }]

function renderPage(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/purchase-bills/new" element={<PurchaseBillCreatePage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('PurchaseBillCreatePage vendor preset (AUT-1843)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // AUT-2585: the vendor is fetched by id; the (first-page) vendor list is never consulted.
    asMock(vendorApi.useVendor).mockImplementation((id: string) => ({
      data: vendors.find((vendor) => vendor.id === id),
      isLoading: false,
    }))
  })

  it('preselects the vendor from ?vendorId=', () => {
    renderPage('/purchase-bills/new?vendorId=vendor-1')
    expect(screen.getByTestId('form-vendor')).toHaveTextContent('vendor-1')
  })

  it.each([
    ['an unknown or foreign vendorId', '/purchase-bills/new?vendorId=foreign'],
    ['no vendorId', '/purchase-bills/new'],
  ])('leaves the vendor empty for %s', (_label, url) => {
    renderPage(url)
    expect(screen.getByTestId('form-vendor')).toHaveTextContent('empty')
  })

  it('preselects a vendor that is not on the first list page (AUT-2585)', () => {
    asMock(vendorApi.useVendors).mockReturnValue({ data: { data: [] }, isLoading: false })
    renderPage('/purchase-bills/new?vendorId=vendor-1')
    expect(screen.getByTestId('form-vendor')).toHaveTextContent('vendor-1')
    expect(vendorApi.useVendors).not.toHaveBeenCalled()
  })

  it('waits for the vendor before showing the form', () => {
    asMock(vendorApi.useVendor).mockReturnValue({ data: undefined, isLoading: true })
    renderPage('/purchase-bills/new?vendorId=vendor-1')
    expect(screen.queryByTestId('form-vendor')).not.toBeInTheDocument()
  })

  it('preselects the order receipt from ?poId= (AUT-2431)', () => {
    renderPage('/purchase-bills/new?vendorId=vendor-1&poId=po-1')
    expect(screen.getByTestId('form-receipt')).toHaveTextContent('po-1')
  })

  it('ignores ?poId= without a valid vendor (AUT-2431)', () => {
    renderPage('/purchase-bills/new?vendorId=foreign&poId=po-1')
    expect(screen.getByTestId('form-receipt')).toHaveTextContent('none')
  })
})
