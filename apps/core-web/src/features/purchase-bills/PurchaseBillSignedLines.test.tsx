import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import * as purchaseApi from '@/api/usePurchaseInvoices'
import * as vendorApi from '@/api/vendors'
import * as inventoryApi from '@/api/inventory'
import type { PurchaseInvoice } from '@/api/types'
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
vi.mock('@/api/vendors')
vi.mock('@/api/inventory')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const form = deFinance.purchaseBills.form
const asMock = <T extends (...args: never[]) => unknown>(fn: T) => fn as unknown as ReturnType<typeof vi.fn>

const billLine = (over: Record<string, unknown> = {}) => ({
  id: 'line-1',
  description: 'Bremsscheibe',
  quantity: '1',
  unit_price: '100',
  tax_rate: '20',
  ...over,
})

describe('PurchaseBillForm minus lines (AUT-3263)', () => {
  const update = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    update.mockResolvedValue({ id: 'bill-1' })
    asMock(purchaseApi.useUnbilledReceipts).mockReturnValue({ data: [], isLoading: false })
    asMock(vendorApi.useVendors).mockReturnValue({ data: { data: [] }, isLoading: false })
    asMock(vendorApi.useVendor).mockReturnValue({ data: { id: 'vendor-1', name: 'Vendor One' }, isLoading: false })
    asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [] }, isLoading: false })
    asMock(purchaseApi.useCreatePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(purchaseApi.useUpdatePurchaseInvoice).mockReturnValue({ mutateAsync: update, isPending: false })
    asMock(purchaseApi.usePostPurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(purchaseApi.useDeletePurchaseInvoiceLine).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(purchaseApi.useDeletePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  })

  const mount = (lines = [billLine()]) =>
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <PurchaseBillForm
            initialData={
              {
                id: 'bill-1',
                vendor_id: 'vendor-1',
                vendor_invoice_number: 'RE-3263',
                invoice_date: '2026-03-29',
                due_date: '2026-04-28',
                status: 'DRAFT',
                total_amount: '120.00',
                lines,
              } as unknown as PurchaseInvoice
            }
            onSuccess={vi.fn()}
            onCancel={vi.fn()}
          />
        </QueryClientProvider>
      </MemoryRouter>,
    )

  const lineQuantities = () => within(screen.getByRole('table')).getAllByRole('textbox', { name: deFinance.columns.qty })
  const qty = () => lineQuantities()[0]!
  const price = () => screen.getAllByRole('textbox', { name: deFinance.columns.unitCost })[0]!
  const lastItems = () => update.mock.calls.at(-1)?.[0].payload.items
  const saved = () => waitFor(() => expect(update).toHaveBeenCalled(), { timeout: 2000 })
  const afterDebounce = () => new Promise((resolve) => setTimeout(resolve, 900))

  it('WHEN -1 is typed as quantity THEN the minus stays and is saved', async () => {
    mount([billLine(), billLine({ id: 'line-2', description: 'Altteil', unit_price: '10' })])
    const second = lineQuantities()[1]!
    fireEvent.change(second, { target: { value: '-' } })
    expect(second).toHaveValue('-')
    expect(screen.getByRole('alert')).toHaveTextContent(form.quantityIssue.unreadable)
    fireEvent.change(second, { target: { value: '-1' } })
    expect(second).toHaveValue('-1')
    await saved()
    expect(lastItems()[1]).toMatchObject({ quantity: -1, unitPrice: 10 })
  })

  it('WHEN 2,5 is typed as quantity THEN 2.5 is saved', async () => {
    mount()
    fireEvent.change(qty(), { target: { value: '2,5' } })
    await saved()
    expect(lastItems()[0]).toMatchObject({ quantity: 2.5 })
  })

  it('WHEN a minus is typed into the price THEN it stays with a message and nothing is saved', async () => {
    mount()
    fireEvent.change(price(), { target: { value: '-5' } })
    expect(price()).toHaveValue('-5')
    expect(screen.getByRole('alert')).toHaveTextContent(form.minusInPrice)
    await afterDebounce()
    expect(update).not.toHaveBeenCalled()
  })

  it('WHEN a line from a purchase order gets a minus THEN it is refused and nothing is saved', async () => {
    mount([billLine({ purchase_order_item_id: 'po-item-1' })])
    fireEvent.change(qty(), { target: { value: '-1' } })
    expect(screen.getByText(form.quantityIssue.minusWithOrder)).toBeInTheDocument()
    await afterDebounce()
    expect(update).not.toHaveBeenCalled()
  })

  it('WHEN minus lines bring the total to 0 THEN a message shows and nothing is saved', async () => {
    mount()
    fireEvent.change(qty(), { target: { value: '-1' } })
    expect(screen.getByRole('alert')).toHaveTextContent(form.totalNotPositive)
    await afterDebounce()
    expect(update).not.toHaveBeenCalled()
  })

  it('WHEN Pfand retour is added and a price typed THEN a line with quantity -1 is saved', async () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: form.quickCost.depositReturn }))
    const prices = screen.getAllByRole('textbox', { name: deFinance.columns.unitCost })
    fireEvent.change(prices[1]!, { target: { value: '12' } })
    await waitFor(
      () => expect(lastItems()?.[1]).toMatchObject({ description: form.quickCost.depositReturn, quantity: -1, unitPrice: 12 }),
      { timeout: 2000 },
    )
  })

  it.each([
    ['freight', 'FREIGHT'],
    ['packaging', 'PACKAGING'],
  ] as const)('WHEN the quick cost %s is added and priced THEN the line is saved with its cost type', async (key, costType) => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: form.quickCost[key] }))
    const prices = screen.getAllByRole('textbox', { name: deFinance.columns.unitCost })
    fireEvent.change(prices[1]!, { target: { value: '24' } })
    await waitFor(
      () => expect(lastItems()?.[1]).toMatchObject({ description: form.quickCost[key], unitPrice: 24, costType }),
      { timeout: 2000 },
    )
  })

  const openDiscount = () => {
    fireEvent.click(screen.getByRole('button', { name: form.quickCost.discount }))
    return screen.getByRole('dialog')
  }

  it.each([
    ['percent', form.discount.percentValue, '5', 'Rabatt 5 %'],
    ['amount', form.discount.amountValue, '5,00', 'Rabatt'],
  ])('WHEN a %s discount is added THEN a minus line with its VAT rate is saved', async (mode, label, value, name) => {
    mount()
    const dialog = openDiscount()
    fireEvent.change(within(dialog).getByLabelText(form.discount.mode), { target: { value: mode } })
    fireEvent.change(within(dialog).getByLabelText(label), { target: { value } })
    fireEvent.click(within(dialog).getByRole('button', { name: form.discount.submit }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await saved()
    expect(lastItems()[1]).toMatchObject({ description: name, quantity: -1, unitPrice: 5, taxRate: 20 })
  })

  it('WHEN the discount has no value or no position THEN the button is disabled with its reason', () => {
    const { unmount } = mount()
    const dialog = openDiscount()
    expect(within(dialog).getByRole('button', { name: form.discount.submit })).toBeDisabled()
    expect(within(dialog).getByTestId('disabled-reason')).toHaveTextContent(form.discount.issue.required)
    unmount()
    mount([])
    expect(within(openDiscount()).getByTestId('disabled-reason')).toHaveTextContent(form.discount.issue.noPositions)
  })
})
