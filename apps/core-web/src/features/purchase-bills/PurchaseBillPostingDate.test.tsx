import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import deCommon from '../../../../../locales/de/common.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import * as purchaseApi from '@/api/usePurchaseInvoices'
import * as vendorApi from '@/api/vendors'
import * as inventoryApi from '@/api/inventory'
import * as postingLockApi from '@/api/usePostingLock'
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
vi.mock('@/api/usePostingLock')
vi.mock('@/api/vendors')
vi.mock('@/api/inventory')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) => fn as unknown as ReturnType<typeof vi.fn>

describe('PurchaseBillForm posting date and autosave (AUT-4613)', () => {
  // Answers after the form has rendered again, like a request.
  const update = vi.fn(() => new Promise((resolve) => setTimeout(() => resolve({ id: 'bill-1' }), 50)))

  beforeEach(() => {
    vi.clearAllMocks()
    asMock(postingLockApi.usePostingLock).mockReturnValue({ lockDay: null, lockedUntil: null, closingUntil: null })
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

  const mount = (postingDate: string | null) =>
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <PurchaseBillForm
            initialData={
              {
                id: 'bill-1',
                vendor_id: 'vendor-1',
                vendor_invoice_number: 'RE-4613',
                invoice_date: '2026-03-10',
                posting_date: postingDate,
                due_date: '2026-04-28',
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

  it.each([
    ['the default posting day moves with it', null],
    ['a chosen posting day is passed by it', '2026-03-12'],
  ])('saves a later bill date picked in the calendar when %s', async (_case, postingDate) => {
    mount(postingDate)
    const billDate = screen.getByLabelText('Rechnungsdatum')

    fireEvent.click(within(billDate.parentElement!).getByRole('button', { name: deCommon.dateField.openCalendar }))
    fireEvent.click(within(screen.getByRole('grid')).getByText('20'))

    await waitFor(() => expect(screen.getByText(deCommon.documentSave.saved)).toBeInTheDocument(), { timeout: 2000 })
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ payload: expect.objectContaining({ invoiceDate: expect.stringContaining('2026-03-20'), postingDate: null }) }),
    )
    expect(screen.queryByText(deCommon.documentSave.invalid)).not.toBeInTheDocument()
    expect(screen.getByLabelText('Buchungsdatum')).toHaveValue('20.03.2026')
  })
})
