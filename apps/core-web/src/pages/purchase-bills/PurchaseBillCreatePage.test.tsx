import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PurchaseBillCreatePage from './PurchaseBillCreatePage'
import * as vendorApi from '@/api/vendors'

vi.mock('@/api/vendors')
vi.mock('@/components/purchase-bills/PurchaseBillForm', () => ({
  PurchaseBillForm: ({ initialVendorId }: { initialVendorId?: string }) => (
    <p data-testid="form-vendor">{initialVendorId || 'empty'}</p>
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
    asMock(vendorApi.useVendors).mockReturnValue({ data: { data: vendors }, isLoading: false })
  })

  it('preselects the vendor from ?vendorId=', () => {
    renderPage('/purchase-bills/new?vendorId=vendor-1')
    expect(screen.getByTestId('form-vendor')).toHaveTextContent('vendor-1')
  })

  it('leaves the vendor empty for an unknown or foreign vendorId', () => {
    renderPage('/purchase-bills/new?vendorId=foreign')
    expect(screen.getByTestId('form-vendor')).toHaveTextContent('empty')
  })

  it('leaves the vendor empty without a vendorId', () => {
    renderPage('/purchase-bills/new')
    expect(screen.getByTestId('form-vendor')).toHaveTextContent('empty')
  })

  it('waits for the vendor list before showing the form', () => {
    asMock(vendorApi.useVendors).mockReturnValue({ data: undefined, isLoading: true })
    renderPage('/purchase-bills/new?vendorId=vendor-1')
    expect(screen.queryByTestId('form-vendor')).not.toBeInTheDocument()
  })
})
