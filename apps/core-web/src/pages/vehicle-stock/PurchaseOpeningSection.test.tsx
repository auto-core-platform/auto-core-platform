import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { VehiclePurchase } from '@/api/vehicle-stock'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { PurchaseOpeningSection } from './PurchaseOpeningSection'

const texts = deVehicleStock.purchase.opening
const mocks = vi.hoisted(() => ({ mutateAsync: vi.fn(), allowed: { value: true } }))

vi.mock('@/api/vehicle-stock', () => ({
  useAddVehiclePurchasePrice: () => ({ mutateAsync: mocks.mutateAsync, isPending: false }),
}))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => ({}) }))
vi.mock('@/access/access', async (original) => ({
  ...(await original<typeof import('@/access/access')>()),
  can: () => mocks.allowed.value,
}))

const purchase = (over: Partial<VehiclePurchase> = {}) =>
  ({
    id: 'p1',
    status: 'RECEIVED',
    acquisition_kind: 'OPENING_BALANCE',
    purchase_price: '0',
    vendor_id: null,
    customer_id: null,
    opening_import: { job_id: 'j1', file_name: 'bestand.csv', applied_at: '2026-03-04T12:00:00.000Z' },
    ...over,
  }) as VehiclePurchase

const renderSection = (value: VehiclePurchase) =>
  render(
    <MemoryRouter>
      <PurchaseOpeningSection purchase={value} />
    </MemoryRouter>,
  )

describe('PurchaseOpeningSection (AUT-4384)', () => {
  beforeEach(() => {
    mocks.mutateAsync.mockReset().mockResolvedValue({})
    mocks.allowed.value = true
  })

  it('shows the import, the unknown seller and the missing price', () => {
    renderSection(purchase())

    expect(screen.getByText(texts.badge)).toBeVisible()
    expect(screen.getByText(texts.sellerUnknown)).toBeVisible()
    expect(screen.getByText(texts.priceMissing)).toBeVisible()
    expect(screen.getByRole('link', { name: /bestand\.csv/ })).toHaveAttribute('href', '/settings/data-import')
    expect(screen.getByRole('button', { name: texts.addPrice })).toBeEnabled()
  })

  it('asks for an amount above 0 and saves it once', async () => {
    renderSection(purchase())
    fireEvent.click(screen.getByRole('button', { name: texts.addPrice }))
    const save = screen.getByRole('button', { name: texts.save })
    expect(save).toBeDisabled()
    expect(save).toHaveAccessibleDescription(texts.priceMissingReason)

    fireEvent.change(screen.getByRole('textbox'), { target: { value: '20000' } })
    fireEvent.click(save)

    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledWith({ id: 'p1', purchasePrice: 20000 }))
  })

  it('offers no price button without the right to receive', () => {
    mocks.allowed.value = false
    renderSection(purchase())

    expect(screen.queryByRole('button', { name: texts.addPrice })).toBeNull()
  })

  it('keeps only the badge for a priced car with a seller', () => {
    renderSection(purchase({ purchase_price: '10000', vendor_id: 'v1' }))

    expect(screen.getByText(texts.badge)).toBeVisible()
    expect(screen.queryByText(texts.priceMissing)).toBeNull()
    expect(screen.queryByText(texts.sellerUnknown)).toBeNull()
  })

  it('renders nothing for a normal purchase', () => {
    renderSection(purchase({ acquisition_kind: 'DIRECT' }))

    expect(screen.queryByTestId('purchase-opening')).toBeNull()
  })
})
