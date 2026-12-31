import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import type { FixtureRole } from '@/access/role-permissions'
import type { PurchaseInvoice } from '@/api/types'
import * as purchaseApi from '@/api/usePurchaseInvoices'
import * as purchaseListApi from '@/api/purchase-invoice-list'
import * as summaryApi from '@/api/purchase-invoice-summary'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import PurchaseBillsPage from './PurchaseBillsPage'

registerGermanUiForTests()

vi.mock('@/api/usePurchaseInvoices')
let role: FixtureRole = 'ADMIN'
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(role) }
})
vi.mock('@/api/purchase-invoice-list')
const fetchMock = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', () => ({ fetchWithAuth: fetchMock }))
vi.mock('@/api/purchase-invoice-summary')
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

const vendor = {
  id: 'vendor-1',
  name: 'Bosch',
  email: 'bosch@example.com',
  account_number: 'A-1',
  is_active: true,
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
}

function makeBill(overrides: Partial<PurchaseInvoice> = {}): PurchaseInvoice {
  return {
    id: 'bill-draft',
    vendor_id: vendor.id,
    vendor,
    vendor_invoice_number: 'VB-001',
    status: 'DRAFT',
    invoice_date: '2026-08-01',
    due_date: '2026-08-15',
    total_amount: '100.00',
    paid_amount: '0.00',
    open_amount: '100.00',
    lines: [],
    createdAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  }
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <SavedViewsProvider userKey="test-user">
        <DashboardWidgetsProvider userKey="test-user">
          <MemoryRouter initialEntries={['/purchase-bills']}>
            <PurchaseBillsPage />
          </MemoryRouter>
        </DashboardWidgetsProvider>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

describe('PurchaseBillsPage row context Delete', () => {
  const mutateAsync = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    asMock(purchaseApi.useDeletePurchaseInvoice).mockReturnValue({
      mutateAsync,
      isPending: false,
    })
  })

  afterEach(() => {
    role = 'ADMIN'
    vi.useRealTimers()
    cleanup()
    vi.restoreAllMocks()
  })

  beforeEach(() => {
    asMock(summaryApi.usePurchaseInvoiceSummary).mockReturnValue({ data: undefined, isError: false })
  })

  it('exposes Delete for draft bills', () => {
    asMock(purchaseListApi.usePurchaseInvoiceListState).mockReturnValue({
      bills: [makeBill()],
      tableProps: { pageCount: 1, isLoading: false },
    })

    renderPage()
    fireEvent.contextMenu(screen.getByText('VB-001'))

    expect(screen.getByRole('button', { name: deFinance.actions.delete })).toBeInTheDocument()
  })

  it('hides Delete for posted bills', () => {
    asMock(purchaseListApi.usePurchaseInvoiceListState).mockReturnValue({
      bills: [makeBill({ id: 'bill-posted', vendor_invoice_number: 'VB-002', status: 'POSTED' })],
      tableProps: { pageCount: 1, isLoading: false },
    })

    renderPage()
    fireEvent.contextMenu(screen.getByText('VB-002'))

    expect(screen.queryByRole('button', { name: deFinance.actions.delete })).not.toBeInTheDocument()
  })

  it('WHEN a posted bill is partially paid THEN the list shows the partial status and the open rest', () => {
    asMock(purchaseListApi.usePurchaseInvoiceListState).mockReturnValue({
      bills: [
        makeBill({
          id: 'bill-part',
          vendor_invoice_number: 'VB-003',
          status: 'POSTED',
          paid_amount: '40.00',
          open_amount: '60.00',
        }),
      ],
      tableProps: { pageCount: 1, isLoading: false },
    })

    renderPage()

    expect(screen.getByText(deFinance.purchaseBills.list.statusPartiallyPaid)).toBeInTheDocument()
    expect(screen.getByText(/Offen.*60,00/)).toBeInTheDocument()
  })

  it('WHEN a posted bill is unpaid THEN the list shows Offen, not Unbezahlt or Gebucht', () => {
    asMock(purchaseListApi.usePurchaseInvoiceListState).mockReturnValue({
      bills: [makeBill({ id: 'bill-open', vendor_invoice_number: 'VB-006', status: 'POSTED' })],
      tableProps: { pageCount: 1, isLoading: false },
    })

    renderPage()

    const row = screen.getByText('VB-006').closest('tr') as HTMLElement
    expect(within(row).getByText(deFinance.purchaseBills.list.statusUnpaid)).toBeInTheDocument()
    // The toolbar quick filter keeps its own "Gebucht" label; the row badge must not.
    expect(within(screen.getByText('VB-006').closest('tr') as HTMLElement).queryByText('Gebucht')).not.toBeInTheDocument()
  })

  it('WHEN a bill is posted THEN the list shows its internal number next to the vendor number', () => {
    asMock(purchaseListApi.usePurchaseInvoiceListState).mockReturnValue({
      bills: [
        makeBill({ id: 'bill-num', vendor_invoice_number: 'VB-004', invoice_number: 'ER-2026-0001', status: 'POSTED' }),
        makeBill({ id: 'bill-draft2', vendor_invoice_number: 'VB-005' }),
      ],
      tableProps: { pageCount: 1, isLoading: false },
    })

    renderPage()

    expect(screen.getByText('ER-2026-0001')).toBeInTheDocument()
    expect(screen.getByText('VB-004')).toBeInTheDocument()
    expect(screen.getByText(deFinance.columns.internalNumber)).toBeInTheDocument()
  })

  it('WHEN a posted unpaid bill is past due THEN the list shows the overdue badge, drafts and paid bills never do', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-06T11:00:00Z') })
    asMock(purchaseListApi.usePurchaseInvoiceListState).mockReturnValue({
      bills: [
        makeBill({ id: 'b1', vendor_invoice_number: 'UIA-ER-02', status: 'POSTED', due_date: '2026-12-01' }),
        makeBill({ id: 'b2', vendor_invoice_number: 'VB-D', status: 'DRAFT', due_date: '2026-12-01' }),
        makeBill({ id: 'b3', vendor_invoice_number: 'VB-P', status: 'PAID', due_date: '2026-12-01', paid_amount: '100.00', open_amount: '0.00' }),
        makeBill({ id: 'b4', vendor_invoice_number: 'VB-S', status: 'POSTED', due_date: '2026-12-08' }),
      ],
      tableProps: { pageCount: 1, isLoading: false },
    })

    renderPage()

    const badges = screen.getAllByTestId('purchase-bill-due-badge').map((el) => el.textContent)
    expect(badges).toEqual(['Überfällig (5 Tage)', 'Fällig in 2 Tagen'])
  })

  it('WHEN a bill has a document THEN only its row shows the paperclip (AUT-3266)', () => {
    asMock(purchaseListApi.usePurchaseInvoiceListState).mockReturnValue({
      bills: [
        makeBill({ id: 'b-doc', vendor_invoice_number: 'VB-DOC', document_uploaded_at: '2026-12-09T10:00:00.000Z' }),
        makeBill({ id: 'b-none', vendor_invoice_number: 'VB-NONE' }),
      ],
      tableProps: { pageCount: 1, isLoading: false },
    })

    renderPage()

    const row = (number: string) => within(screen.getByText(number).closest('tr') as HTMLElement)
    expect(row('VB-DOC').getByRole('img', { name: deFinance.purchaseBills.list.hasDocument })).toBeInTheDocument()
    expect(row('VB-NONE').queryByRole('img', { name: deFinance.purchaseBills.list.hasDocument })).not.toBeInTheDocument()
  })

  it('WHEN "Ohne Beleg" is tapped THEN the list asks for bills without a document, a second tap clears (AUT-3266)', () => {
    asMock(purchaseListApi.usePurchaseInvoiceListState).mockReturnValue({
      bills: [],
      tableProps: { pageCount: 1, isLoading: false },
    })
    renderPage()
    const chip = screen.getByRole('button', { name: deFinance.purchaseBills.list.withoutDocument })
    const filters = () => asMock(purchaseListApi.usePurchaseInvoiceListState).mock.lastCall?.[0].filters

    fireEvent.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'true')
    expect(filters()).toContainEqual({ field: 'document', value: 'missing' })

    fireEvent.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'false')
    expect(filters()).not.toContainEqual(expect.objectContaining({ field: 'document' }))
  })

  it('deletes a draft bill after confirmation', async () => {
    mutateAsync.mockResolvedValue('bill-draft')
    asMock(purchaseListApi.usePurchaseInvoiceListState).mockReturnValue({
      bills: [makeBill()],
      tableProps: { pageCount: 1, isLoading: false },
    })

    renderPage()
    fireEvent.contextMenu(screen.getByText('VB-001'))
    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.delete }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('VB-001')
    expect(dialog).toHaveTextContent('Bosch')
    expect(dialog).toHaveTextContent('100,00')
    expect(mutateAsync).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: deFinance.actions.delete }))

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith('bill-draft')
    })
    expect(toast.success).toHaveBeenCalledWith(deFinance.purchaseBills.list.deleted)
  })

  it('WHEN the delete dialog of a draft with an e-invoice is cancelled THEN it said that the file is kept and nothing is deleted', async () => {
    asMock(purchaseListApi.usePurchaseInvoiceListState).mockReturnValue({
      bills: [makeBill({ supplier_e_invoice_receipt_id: 'receipt-1' })],
      tableProps: { pageCount: 1, isLoading: false },
    })

    renderPage()
    fireEvent.contextMenu(screen.getByText('VB-001'))
    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.delete }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(deFinance.purchaseBills.eInvoice.deleteKeepsFile)
    fireEvent.click(within(dialog).getByRole('button', { name: deFinance.actions.cancel }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('toasts the backend error when delete is rejected', async () => {
    mutateAsync.mockRejectedValue(new Error('Invoice not found or no longer in DRAFT status'))
    asMock(purchaseListApi.usePurchaseInvoiceListState).mockReturnValue({
      bills: [makeBill()],
      tableProps: { pageCount: 1, isLoading: false },
    })

    renderPage()
    fireEvent.contextMenu(screen.getByText('VB-001'))
    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.delete }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: deFinance.actions.delete }))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(deFinance.purchaseBills.list.deleteFailed)
    })
  })
})

describe('PurchaseBillsPage actions follow the role (AUT-1521)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    asMock(purchaseApi.useDeletePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(purchaseListApi.usePurchaseInvoiceListState).mockReturnValue({
      bills: [makeBill()],
      tableProps: { pageCount: 1, isLoading: false },
    })
  })

  afterEach(() => {
    role = 'ADMIN'
    cleanup()
    vi.restoreAllMocks()
  })

  it('WHEN SALES opens the list THEN the Rechnung button is shown', () => {
    role = 'SALES'
    renderPage()
    expect(screen.getByRole('link', { name: deFinance.purchaseBills.list.create })).toHaveAttribute('href', '/purchase-bills/new')
  })

  it('WHEN ACCOUNTING opens the list THEN the Rechnung button and draft Delete are offered (AUT-3257)', () => {
    role = 'ACCOUNTING'
    renderPage()
    expect(screen.getByText('VB-001')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: deFinance.purchaseBills.list.create })).toHaveAttribute('href', '/purchase-bills/new')
    fireEvent.contextMenu(screen.getByText('VB-001'))
    expect(screen.getByRole('button', { name: deFinance.actions.delete })).toBeInTheDocument()
  })
})

describe('PurchaseBillsPage summary tiles (AUT-1531)', () => {
  const SUMMARY = {
    open: { count: 3, amount: '1080.00' },
    overdue: { count: 1, amount: '763.20' },
    due_soon: { count: 1, amount: '200.00' },
    skonto: { count: 0, amount: '0.00' },
  }
  const listState = { bills: [makeBill()], tableProps: { pageCount: 1, isLoading: false } }

  beforeEach(() => {
    vi.clearAllMocks()
    asMock(purchaseApi.useDeletePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(purchaseListApi.usePurchaseInvoiceListState).mockReturnValue(listState)
    asMock(summaryApi.usePurchaseInvoiceSummary).mockReturnValue({ data: SUMMARY, isError: false })
  })

  afterEach(() => {
    cleanup()
  })

  const lastListQuery = () => {
    const calls = asMock(purchaseListApi.usePurchaseInvoiceListState).mock.calls
    return calls[calls.length - 1][0] as { filters: { field: string; value: string }[] }
  }

  it('WHEN a tile is clicked THEN the matching filter is applied, and a second click clears it', async () => {
    renderPage()

    fireEvent.click(screen.getByTestId('purchase-bill-summary-overdue'))
    await waitFor(() => expect(lastListQuery().filters).toEqual(expect.arrayContaining([
      { field: 'due', value: 'overdue' },
      { field: 'status', value: 'POSTED' },
    ])))
    expect(screen.getByTestId('purchase-bill-summary-overdue')).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByTestId('purchase-bill-summary-due_soon'))
    await waitFor(() => expect(lastListQuery().filters).toEqual(expect.arrayContaining([{ field: 'due', value: 'due_soon' }])))

    fireEvent.click(screen.getByTestId('purchase-bill-summary-open'))
    await waitFor(() => expect(lastListQuery().filters.some((f) => f.field === 'due')).toBe(false))
    expect(lastListQuery().filters).toEqual(expect.arrayContaining([{ field: 'status', value: 'POSTED' }]))

    fireEvent.click(screen.getByTestId('purchase-bill-summary-open'))
    await waitFor(() => expect(lastListQuery().filters.some((f) => f.field === 'status')).toBe(false))
  })

  it('WHEN "E-Rechnung prüfen" is on THEN the received files replace the bills until it is off (AUT-4302)', async () => {
    fetchMock.mockImplementation(async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              id: 'receipt-1',
              status: 'NEEDS_REVIEW',
              filename: 'rechnung.xml',
              receivedAt: '2026-12-01T00:00:00.000Z',
              sellerName: 'Teile Beispiel GmbH',
              invoiceNumber: 'RE-4302',
              issueDate: '2026-12-01',
              grandTotal: '120.00',
              currency: 'EUR',
              legalEntityId: 'company-1',
              findingCodes: ['RECIPIENT_MISMATCH'],
            },
          ],
          nextCursor: null,
        }),
      ),
    )
    renderPage()
    const eInvoice = deFinance.purchaseBills.eInvoice

    fireEvent.click(screen.getByTestId('e-invoice-review-chip'))

    const row = await screen.findByRole('link', { name: /RE-4302/ })
    expect(row).toHaveTextContent(eInvoice.finding.RECIPIENT_MISMATCH)
    expect(row.getAttribute('href')).toContain('eInvoice=receipt-1')
    expect(screen.queryByText('VB-001')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('e-invoice-review-chip'))
    expect(await screen.findByText('VB-001')).toBeInTheDocument()
  })
})
