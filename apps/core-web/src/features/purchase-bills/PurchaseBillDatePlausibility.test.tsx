import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { addMonths, format, parseISO, subMonths, subYears } from 'date-fns'
import { toast } from 'sonner'
import deCommon from '../../../../../locales/de/common.json'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import * as purchaseApi from '@/api/usePurchaseInvoices'
import * as vendorApi from '@/api/vendors'
import * as inventoryApi from '@/api/inventory'
import * as postingLockApi from '@/api/usePostingLock'
import type { PurchaseInvoice } from '@/api/types'
import { siteToday } from './date-plausibility'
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
vi.mock('@/api/usePostingLock')
vi.mock('@/api/vendors')
vi.mock('@/api/inventory')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) => fn as unknown as ReturnType<typeof vi.fn>

const texts = deFinance.purchaseBills.form
// Every date is derived from today, the way the form judges it.
const today = () => parseISO(siteToday())
const iso = (date: Date) => format(date, 'yyyy-MM-dd')
const typedForm = (date: Date) => format(date, 'dd.MM.yyyy')

describe('PurchaseBillForm date plausibility (AUT-3267)', () => {
  const update = vi.fn().mockResolvedValue({ id: 'bill-1' })
  const post = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    asMock(postingLockApi.usePostingLock).mockReturnValue({ lockDay: null, lockedUntil: null, closingUntil: null })
    asMock(purchaseApi.useUnbilledReceipts).mockReturnValue({ data: [], isLoading: false })
    asMock(vendorApi.useVendors).mockReturnValue({ data: { data: [] }, isLoading: false })
    asMock(vendorApi.useVendor).mockReturnValue({ data: { id: 'vendor-1', name: 'Vendor One' }, isLoading: false })
    asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [] }, isLoading: false })
    asMock(purchaseApi.useCreatePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(purchaseApi.useUpdatePurchaseInvoice).mockReturnValue({ mutateAsync: update, isPending: false })
    asMock(purchaseApi.usePostPurchaseInvoice).mockReturnValue({ mutateAsync: post })
    asMock(purchaseApi.useDeletePurchaseInvoiceLine).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(purchaseApi.useDeletePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  })

  const mount = (invoiceDate: Date, dueDate: Date = invoiceDate) =>
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <PurchaseBillForm
            initialData={
              {
                id: 'bill-1',
                vendor_id: 'vendor-1',
                vendor_invoice_number: 'RE-3267',
                invoice_date: iso(invoiceDate),
                posting_date: null,
                due_date: iso(dueDate),
                status: 'DRAFT',
                total_amount: '120.00',
                lines: [{ id: 'line-1', description: 'Bremsscheibe', quantity: '1', unit_price: '100', tax_rate: '20' }],
              } as unknown as PurchaseInvoice
            }
            onSuccess={vi.fn()}
            onCancel={vi.fn()}
          />
        </QueryClientProvider>
      </MemoryRouter>,
    )

  const typeBillDate = (date: Date) =>
    fireEvent.change(screen.getByLabelText(texts.invoiceDate), { target: { value: typedForm(date) } })

  it.each([
    ['in the future', () => addMonths(today(), 5), texts.invoiceDateInFuture],
    ['in the previous year', () => new Date(today().getFullYear() - 1, 11, 31), texts.invoiceDatePreviousYear],
    ['older than 12 months', () => subMonths(today(), 14), texts.invoiceDateOld],
  ])('WHEN the bill date is %s THEN a yellow hint shows and it is still saved', async (_case, date, hint) => {
    mount(today(), addMonths(today(), 12))
    expect(screen.queryByText(hint)).not.toBeInTheDocument()

    typeBillDate(date())

    expect(screen.getByText(hint)).toHaveClass('text-warning')
    expect(screen.getByLabelText(texts.invoiceDate)).toHaveAccessibleDescription(hint)
    await waitFor(
      () => expect(update).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ invoiceDate: iso(date()) }) })),
      { timeout: 2000 },
    )
  })

  it.each([
    ['more than 1 year ahead', () => addMonths(today(), 13)],
    ['more than 5 years back', () => subYears(today(), 6)],
    ['in 1926', () => new Date(1926, 11, 1)],
  ])('WHEN the bill date is %s THEN a field error shows and nothing is saved or posted', async (_case, date) => {
    mount(today(), addMonths(today(), 12))

    typeBillDate(date())

    expect(screen.getByText(texts.invoiceDateOutOfRange)).toHaveAttribute('role', 'alert')
    expect(screen.getByLabelText(texts.invoiceDate)).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText(deCommon.documentSave.invalid)).toBeInTheDocument()
    // The header button only opens the confirmation; posting starts from the button inside it.
    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.postBill }))
    const confirm = within(screen.getByRole('alertdialog')).getByRole('button', { name: deFinance.actions.postBill })
    await waitFor(() => expect(confirm).toBeEnabled())
    fireEvent.click(confirm)
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(texts.invoiceDateOutOfRange))
    await new Promise((resolve) => setTimeout(resolve, 1000))
    expect(update).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()
  })

  it('WHEN a new bill has an impossible date THEN creating the draft is refused', async () => {
    const create = vi.fn()
    asMock(purchaseApi.useCreatePurchaseInvoice).mockReturnValue({ mutateAsync: create })
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <PurchaseBillForm initialVendorId="vendor-1" onSuccess={vi.fn()} onCancel={vi.fn()} />
        </QueryClientProvider>
      </MemoryRouter>,
    )
    fireEvent.change(document.getElementById('vendorInvoiceNumber')!, { target: { value: 'RE-3267' } })
    const search = screen.getByPlaceholderText(texts.searchPartsPlaceholder)
    fireEvent.change(search, { target: { value: 'Fracht' } })
    await new Promise((resolve) => setTimeout(resolve, 400))
    fireEvent.keyDown(search, { key: 'Enter' })
    fireEvent.change(screen.getByLabelText(deFinance.columns.unitCost), {
      target: { value: '10' },
    })
    typeBillDate(new Date(1926, 11, 1))

    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.createDraft }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(texts.invoiceDateOutOfRange))
    expect(create).not.toHaveBeenCalled()
  })

  it('WHEN the due date is more than 2 years after the bill date THEN a hint shows', () => {
    mount(today(), addMonths(today(), 25))

    expect(screen.getByText(texts.dueDateFarAfterInvoiceDate)).toHaveClass('text-warning')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('WHEN the dates are ordinary THEN no hint shows', () => {
    mount(today(), addMonths(today(), 1))

    for (const hint of [texts.invoiceDateInFuture, texts.invoiceDatePreviousYear, texts.invoiceDateOld, texts.dueDateFarAfterInvoiceDate]) {
      expect(screen.queryByText(hint)).not.toBeInTheDocument()
    }
  })
})
