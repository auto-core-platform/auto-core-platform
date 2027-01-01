import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { PurchaseInvoice } from '@/api/types'
import * as inventoryApi from '@/api/inventory'
import * as linkableApi from '@/api/linkable-vehicle-purchases'
import * as purchaseApi from '@/api/usePurchaseInvoices'
import * as vendorApi from '@/api/vendors'
import { PurchaseBillForm } from './PurchaseBillForm'

registerGermanUiForTests()

vi.mock('./components/PurchaseBillLegalEntityField', () => ({
  PurchaseBillLegalEntityField: () => null,
  PurchaseBillLegalEntityAssign: () => null,
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/api/usePurchaseInvoices')
vi.mock('@/api/linkable-vehicle-purchases')
vi.mock('@/api/vendors')
vi.mock('@/api/inventory')

const texts = deFinance.purchaseBills
const asMock = (fn: unknown) => fn as ReturnType<typeof vi.fn>
const update = vi.fn()

const golf = {
  id: 'golf',
  purchase_number: 'FA-1',
  vehicle: 'VW Golf',
  seller_invoice_number: 'RE-100',
  purchase_price: '30000.00',
  tax_basis: 'VAT_SHOWN',
}

const billLine = (id: string, description: string, unitPrice: string, extra: object = {}) => ({
  id,
  description,
  quantity: '1',
  unit_price: unitPrice,
  tax_rate: 20,
  tax_code: 'DOMESTIC',
  cost_type: null,
  ...extra,
})

function mount(lines: object[]) {
  const bill = {
    id: 'bill-1',
    vendor_id: 'vendor-1',
    vendor_invoice_number: 'RE-100',
    invoice_date: '2026-11-02',
    due_date: '2026-12-02',
    status: 'DRAFT',
    total_amount: '30360.00',
    lines,
  }
  render(
    <MemoryRouter initialEntries={['/purchase-bills/bill-1']}>
      <QueryClientProvider client={new QueryClient()}>
        <PurchaseBillForm initialData={bill as unknown as PurchaseInvoice} onSuccess={vi.fn()} onCancel={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

const carSelect = (description: string) =>
  screen.getByRole('combobox', { name: `${texts.vehicle.label}: ${description}` })
const savedItems = () => update.mock.lastCall?.[0].payload.items

describe('supplier bill with a received car (AUT-4881)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    update.mockResolvedValue({ id: 'bill-1' })
    asMock(linkableApi.useLinkableVehiclePurchases).mockReturnValue({ data: [golf] })
    asMock(purchaseApi.useUnbilledReceipts).mockReturnValue({ data: [], isLoading: false })
    asMock(purchaseApi.useCreatePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(purchaseApi.useUpdatePurchaseInvoice).mockReturnValue({ mutateAsync: update, isPending: false })
    asMock(purchaseApi.usePostPurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(purchaseApi.useDeletePurchaseInvoiceLine).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(purchaseApi.useDeletePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(vendorApi.useVendors).mockReturnValue({ data: { data: [] }, isLoading: false })
    asMock(vendorApi.useVendor).mockReturnValue({ data: { id: 'vendor-1', name: 'Autohaus Beispiel' }, isLoading: false })
    asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [] }, isLoading: false })
  })

  it('WHEN the bill number matches a car THEN one click links the line with its price and saves it', async () => {
    mount([billLine('l-1', 'Transport', '300'), billLine('l-2', 'Golf', '25000')])

    expect(screen.getByTestId('vehicle-proposal')).toHaveTextContent('VW Golf · FA-1')
    fireEvent.click(screen.getByRole('button', { name: texts.vehicle.link }))

    expect(carSelect('Golf')).toHaveValue('golf')
    expect(screen.queryByTestId('vehicle-proposal')).not.toBeInTheDocument()
    await waitFor(() => expect(savedItems()?.[1]).toMatchObject({ vehiclePurchaseId: 'golf', costType: null }))
    expect(savedItems()[0]).not.toHaveProperty('vehiclePurchaseId')
  })

  it('WHEN it is unclear which line is the car THEN the user is asked to choose it on the line', () => {
    mount([billLine('l-1', 'Transport', '300'), billLine('l-2', 'Golf', '24000')])

    expect(screen.getByTestId('vehicle-proposal')).toHaveTextContent(texts.vehicle.chooseLine)
    expect(screen.queryByRole('button', { name: texts.vehicle.link })).not.toBeInTheDocument()
    fireEvent.change(carSelect('Golf'), { target: { value: 'golf' } })

    // The car is taken, so the other line has nothing left to choose, and the car has no cost type.
    expect(screen.queryByRole('combobox', { name: `${texts.vehicle.label}: Transport` })).not.toBeInTheDocument()
    expect(screen.getAllByRole('combobox', { name: texts.costType.label })).toHaveLength(1)
  })

  it('WHEN a linked car is no longer offered THEN it stays readable and can be taken off', async () => {
    asMock(linkableApi.useLinkableVehiclePurchases).mockReturnValue({ data: [] })
    mount([
      billLine('l-1', 'Golf', '25000', {
        vehicle_purchase_id: 'golf',
        vehicle_purchase: { id: 'golf', purchase_number: 'FA-1', make: 'VW', model: 'Golf' },
      }),
    ])

    expect(carSelect('Golf')).toHaveDisplayValue('VW Golf · FA-1')
    fireEvent.change(carSelect('Golf'), { target: { value: '' } })
    await waitFor(() => expect(savedItems()?.[0]).not.toHaveProperty('vehiclePurchaseId'))
  })
})
