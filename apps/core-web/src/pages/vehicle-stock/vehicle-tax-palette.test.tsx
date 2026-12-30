import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, renderHook } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { VehiclePurchase, VehicleSale } from '@/api/vehicle-stock'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { PurchaseTaxSection } from './PurchaseTaxSection'
import { VehicleSaleTaxControls } from './VehicleSaleTaxControls'
import { emptyPurchaseTax } from './purchase-tax'

// The tax case card has its own test (components/tax-case).
vi.mock('@/components/tax-case/TaxCaseCard', () => ({ TaxCaseCard: () => null }))
vi.mock('@/access/use-access', () => {
  const access = accessForRole('ADMIN')
  return { useAccess: () => access }
})
vi.mock('@/api/vehicle-stock', () => {
  const mutation = { mutateAsync: vi.fn(), isPending: false }
  return {
    useSetVehicleSaleMarginWaiver: () => mutation,
    useConfirmVehiclePurchaseTax: () => mutation,
  }
})

afterEach(cleanup)

/** AUT-3579: the two tax actions are page buttons and Cmd+K entries. */
const paletteIds = (entity: 'vehicle_sale' | 'vehicle_purchase', id: string) =>
  renderHook(() => useCurrentRecordActions({ entity, id })).result.current.map((item) => item.id)

const sale = { id: 'sale-1', status: 'DRAFT', vehicle_tax_scheme: 'MARGIN' } as unknown as VehicleSale

function renderSale(props: Partial<Parameters<typeof VehicleSaleTaxControls>[0]> = {}) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <VehicleSaleTaxControls sale={sale} locked={false} block={null} {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('vehicle tax actions in the command palette', () => {
  it('WHEN a draft sale of a margin car is shown THEN the waiver is offered', () => {
    renderSale()
    expect(paletteIds('vehicle_sale', 'sale-1')).toContain('vehicleSale.marginWaiver')
  })

  it('WHEN the sale is locked THEN the waiver is not offered', () => {
    renderSale({ locked: true })
    expect(paletteIds('vehicle_sale', 'sale-1')).toEqual([])
  })

  it('WHEN old stock of a business has no tax case THEN saving it is offered', () => {
    render(
      <PurchaseTaxSection
        purchase={{ id: 'purchase-1', status: 'RECEIVED', tax_basis: null } as unknown as VehiclePurchase}
        form={{ ...emptyPurchaseTax, tax_basis: 'VAT_SHOWN' }}
        business
        isDraft={false}
        onChange={() => undefined}
      />,
    )
    expect(paletteIds('vehicle_purchase', 'purchase-1')).toContain('vehiclePurchase.confirmTax')
  })
})
