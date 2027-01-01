import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import InvoiceDetailPage from './InvoiceDetailPage'
import { deSales } from '@/test/de-sales'
import * as salesApi from '@/api/sales'
import type { Invoice, InvoiceItem } from '@/api/types'
import { formatCurrency } from '@/lib/utils'
import { formatDateShort, formatPercent } from '@/lib/format'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import deFinance from '../../../../../locales/de/finance.json'
import { findPageStep, runPageStep } from '@/test/page-steps'

const detail = deSales.invoices.detail

let mockRole: FixtureRole | null = 'OWNER'
let mockCreditContext: unknown
let mockSettlement: unknown
let mockWorkshop: { data?: unknown; isLoading: boolean; error: unknown }
const creditContextArgs: string[] = []
const workshopOrderArgs: string[] = []
const settlementArgs: (string | undefined)[] = []

vi.mock('@/hooks/usePdfDownload', () => ({
  usePdfDownload: () => ({ download: vi.fn(), isLoading: false, isDownloading: false }),
}))
vi.mock('@/api/sales', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/sales')>()), useInvoice: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mockRole) }))
vi.mock('@/api/useCreditNotes', () => ({
  useInvoiceCreditContext: (invoiceId: string) => {
    creditContextArgs.push(invoiceId)
    return { data: mockCreditContext }
  },
}))
vi.mock('@/api/workshop', () => ({
  useWorkshopOrder: (id: string) => {
    workshopOrderArgs.push(id)
    return mockWorkshop
  },
}))
vi.mock('@/api/invoices', () => ({
  fetchInvoicePdfGenerationError: vi.fn().mockResolvedValue(null),
}))
vi.mock('@/api/useInvoiceSettlement', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/useInvoiceSettlement')>()),
  useInvoiceSettlement: (invoiceId?: string) => {
    settlementArgs.push(invoiceId)
    return { data: mockSettlement }
  },
}))
vi.mock('@/components/finance/create-credit-note-dialog-content', () => ({
  CreateCreditNoteDialog: (props: {
    invoice: Invoice
    open: boolean
    onCreated: (creditNoteId: string) => void
  }) => (
    <div data-testid="credit-note-dialog" data-open={String(props.open)} data-invoice={props.invoice.id}>
      <button type="button" onClick={() => props.onCreated('cn-9')}>
        stub-created
      </button>
    </div>
  ),
}))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

const customer = {
  id: 'cust-1',
  type: 'PRIVATE' as const,
  first_name: 'Ada',
  last_name: 'Lovelace',
  email: 'ada@example.com',
}

function makeItem(overrides: Partial<InvoiceItem> = {}): InvoiceItem {
  return {
    id: 'item-1',
    description: 'Oil filter',
    quantity: '1.00',
    unit_price: '10.00',
    tax_rate: 20,
    ...overrides,
  }
}

function makeInvoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: 'inv-1',
    status: 'FINALIZED',
    customer_id: customer.id,
    customer,
    date: '2026-01-15T00:00:00.000Z',
    due_date: '2026-01-29T00:00:00.000Z',
    total_net: '100.00',
    total_tax: '20.00',
    total_gross: '120.00',
    items: [],
    invoice_number: 'RE-2026-0001',
    ...overrides,
  }
}

function makeCreditNote(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cn-1',
    originalInvoiceId: 'inv-1',
    status: 'FINALIZED',
    creditNumber: 'GS-2026-0001',
    date: '2026-01-20',
    reason: 'Damaged part',
    version: 1,
    totalNet: '10.00',
    totalTax: '2.00',
    totalGross: '12.00',
    items: [],
    remainingLines: [],
    ...overrides,
  }
}

function setInvoiceQuery(query: { data?: Invoice; isLoading?: boolean; isError?: boolean; error?: unknown }) {
  asMock(salesApi.useInvoice).mockReturnValue({
    data: undefined,
    isPending: Boolean(query.isLoading),
    isLoading: false,
    isError: false,
    error: null,
    ...query,
  })
}

function renderPage(invoice?: Invoice) {
  if (invoice) setInvoiceQuery({ data: invoice })
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/sales/invoices/inv-1']}>
        <Routes>
          <Route path="/sales/invoices/:id" element={<InvoiceDetailPage />} />
          <Route path="/sales/invoices/:id/edit" element={<div>Draft editor</div>} />
          <Route path="/finance/credit-notes/:id" element={<div>Credit note page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** The amount of a line of the totals bar. */
function totalsValue(id: 'net' | 'tax' | 'gross') {
  return screen.getByTestId(`invoice-total-${id}`).querySelector('dd')?.textContent
}

/** The value behind a label of a card. */
function factValue(card: string, label: string) {
  return within(screen.getByTestId(card)).getByText(label).nextSibling?.textContent
}

/** Every row under the column titles, the heading of a group with its sum included. */
function bodyRows() {
  const [, ...bodies] = within(screen.getByRole('table')).getAllByRole('rowgroup')
  return bodies.flatMap((body) =>
    [...body.querySelectorAll('tr')].map((row) => [...row.querySelectorAll('th, td')].map((cell) => cell.textContent)),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mockRole = 'OWNER'
  mockCreditContext = undefined
  mockSettlement = undefined
  mockWorkshop = { data: undefined, isLoading: false, error: null }
  creditContextArgs.length = 0
  workshopOrderArgs.length = 0
  settlementArgs.length = 0
})

afterEach(() => {
  cleanup()
})

describe('InvoiceDetailPage characterization: tables (AUT-659)', () => {
  // Regression guard: the lines come from the table of the page kit, which turns into cards instead of scrolling sideways.
  it('WHEN the invoice detail renders THEN there is one table with all lines, inside its own frame', () => {
    const { container } = renderPage(
      makeInvoice({ items: [makeItem({ id: 'a', description: 'Labour' }), makeItem({ id: 'b', description: 'Oil filter' })] }),
    )

    const tables = [...container.querySelectorAll('table')]
    expect(tables).toHaveLength(1)
    expect(tables[0].parentElement).toHaveClass('@container/table', 'overflow-hidden')
    expect(screen.getByText('Labour')).toBeInTheDocument()
    expect(screen.getByText('Oil filter')).toBeInTheDocument()
  })
})

describe('InvoiceDetailPage characterization: load states', () => {
  // Regression: the loading state was a bare text block instead of a skeleton.
  it('WHEN the invoice detail is loading THEN a Skeleton is shown instead of the loading text', async () => {
    setInvoiceQuery({ isLoading: true })
    const { container } = renderPage()
    expect(await screen.findByRole('status')).toHaveAttribute('aria-busy', 'true')
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  })

  it('shows not found for a 404 error', () => {
    setInvoiceQuery({ isError: true, error: { status: 404, message: 'Not Found' } })
    renderPage()
    expect(screen.getByText(detail.notFound)).toBeInTheDocument()
  })

  it('shows the load-failed fallback for other errors', () => {
    setInvoiceQuery({ isError: true, error: 'boom' })
    renderPage()
    expect(screen.getByText(detail.loadFailed)).toBeInTheDocument()
    expect(screen.queryByText(detail.notFound)).not.toBeInTheDocument()
  })

  it('shows not found when the query settles without an invoice', () => {
    setInvoiceQuery({})
    renderPage()
    expect(screen.getByText(detail.notFound)).toBeInTheDocument()
  })

  it('keeps a draft without a sales order on the detail page', () => {
    renderPage(makeInvoice({ status: 'DRAFT', invoice_number: null, id: 'inv-12345678-abcd' }))
    expect(screen.queryByText('Draft editor')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Rechnung' })).toBeInTheDocument()
  })
})

describe('InvoiceDetailPage characterization: header and info', () => {
  it('shows status, customer name and formatted dates', () => {
    renderPage(makeInvoice())
    expect(screen.getByRole('heading', { name: 'RE-2026-0001' })).toBeInTheDocument()
    expect(screen.getByText(detail.invoiceInfo)).toBeInTheDocument()
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument()
    // Invoice date and, without stored supply dates, the supply date fallback.
    expect(factValue('invoice-data', detail.date)).toBe('15.01.2026')
    expect(factValue('invoice-data', detail.supplyDate)).toBe('15.01.2026')
    expect(screen.getByText(formatDateShort('2026-01-29T00:00:00.000Z'))).toBeInTheDocument()
  })

  it('shows a stored supply period next to the invoice dates', () => {
    renderPage(
      makeInvoice({
        supply_date_from: '2026-01-02T00:00:00.000Z',
        supply_date_to: '2026-01-09T00:00:00.000Z',
      }),
    )
    expect(factValue('invoice-data', detail.supplyDate)).toBe('02.01. – 09.01.2026')
  })

  it('names both years of a supply period over New Year', () => {
    renderPage(makeInvoice({ supply_date_from: '2025-12-29T00:00:00.000Z', supply_date_to: '2026-01-09T00:00:00.000Z' }))
    expect(factValue('invoice-data', detail.supplyDate)).toBe('29.12.2025 – 09.01.2026')
  })

  it('shows a single stored supply date once', () => {
    renderPage(makeInvoice({ supply_date_from: '2026-01-02T00:00:00.000Z', supply_date_to: '2026-01-02T00:00:00.000Z' }))
    expect(factValue('invoice-data', detail.supplyDate)).toBe('02.01.2026')
  })

  it('names a company by its company name', () => {
    renderPage(
      makeInvoice({
        customer: { ...customer, type: 'COMPANY', company_name: 'Garage GmbH' },
      }),
    )
    expect(screen.getByText('Garage GmbH')).toBeInTheDocument()
    expect(screen.queryByText('Ada Lovelace')).not.toBeInTheDocument()
  })

  it('falls back to the trimmed person name for a company without a company name', () => {
    renderPage(
      makeInvoice({
        customer: { ...customer, type: 'COMPANY', company_name: '', last_name: '' },
      }),
    )
    expect(screen.getByText('Ada', { exact: true })).toBeInTheDocument()
  })
})

const CREATE_CREDIT_NOTE = ENTITY_ACTION_IDS.invoiceCreateCreditNote

describe('InvoiceDetailPage characterization: credit notes', () => {
  it('lets an owner open the credit note dialog and navigates to the created note', async () => {
    renderPage(makeInvoice())
    expect(creditContextArgs.every((arg) => arg === 'inv-1')).toBe(true)
    const dialog = screen.getByTestId('credit-note-dialog')
    expect(dialog).toHaveAttribute('data-open', 'false')
    expect(dialog).toHaveAttribute('data-invoice', 'inv-1')
    expect(screen.queryByText(detail.creditNoteGuidance)).not.toBeInTheDocument()

    await runPageStep(CREATE_CREDIT_NOTE)
    await waitFor(() => expect(screen.getByTestId('credit-note-dialog')).toHaveAttribute('data-open', 'true'))

    fireEvent.click(screen.getByRole('button', { name: 'stub-created' }))
    expect(screen.getByText('Credit note page')).toBeInTheDocument()
  })

  it.each(['ISSUED', 'PAID'] as const)('offers a credit note on a %s invoice', async (status) => {
    renderPage(makeInvoice({ status }))
    expect(await findPageStep(CREATE_CREDIT_NOTE)).toBeInTheDocument()
  })

  it('shows guidance instead of the action to a role that cannot manage credit notes', async () => {
    mockRole = null
    renderPage(makeInvoice())
    expect(creditContextArgs.every((arg) => arg === '')).toBe(true)
    expect(screen.getByText(detail.creditNoteGuidance)).toBeInTheDocument()
    expect(await findPageStep(CREATE_CREDIT_NOTE)).toBeNull()
    expect(screen.queryByTestId('credit-note-dialog')).not.toBeInTheDocument()
  })

  it('offers neither action nor guidance on a non-eligible invoice', async () => {
    mockRole = null
    renderPage(makeInvoice({ status: 'DRAFT' }))
    expect(screen.queryByText(detail.creditNoteGuidance)).not.toBeInTheDocument()
    expect(await findPageStep(CREATE_CREDIT_NOTE)).toBeNull()
  })

  it('hides the action and shows the coverage badge on a fully credited invoice', async () => {
    mockCreditContext = { creditNotes: [], remainingLines: [], coverageStatus: 'FULLY_CREDITED' }
    renderPage(makeInvoice())
    expect(screen.getByText(detail.creditFully)).toBeInTheDocument()
    expect(await findPageStep(CREATE_CREDIT_NOTE)).toBeNull()
  })

  it('keeps the action and shows the partial badge on a partially credited invoice', async () => {
    mockCreditContext = { creditNotes: [], remainingLines: [], coverageStatus: 'PARTIALLY_CREDITED' }
    renderPage(makeInvoice())
    expect(screen.getByText(detail.creditPartially)).toBeInTheDocument()
    expect(await findPageStep(CREATE_CREDIT_NOTE)).toBeInTheDocument()
  })

  it('shows no coverage badge and no related card without credit notes', () => {
    mockCreditContext = { creditNotes: [], remainingLines: [], coverageStatus: 'NONE' }
    renderPage(makeInvoice())
    expect(screen.queryByText(detail.creditPartially)).not.toBeInTheDocument()
    expect(screen.queryByText(detail.creditFully)).not.toBeInTheDocument()
    expect(screen.queryByText(detail.relatedCreditNotes)).not.toBeInTheDocument()
  })

  it('lists related credit notes with link, reason, amount and status', () => {
    mockCreditContext = {
      creditNotes: [
        makeCreditNote(),
        makeCreditNote({ id: 'cn-draft-123456', creditNumber: null, reason: 'Goodwill', totalGross: '5.50', status: 'DRAFT' }),
      ],
      remainingLines: [],
      coverageStatus: 'PARTIALLY_CREDITED',
    }
    renderPage(makeInvoice())
    expect(screen.getByText(detail.relatedCreditNotes)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'GS-2026-0001' })).toHaveAttribute('href', '/finance/credit-notes/cn-1')
    expect(screen.getByRole('link', { name: /Gutschrift-Entwurf vom/ })).toHaveAttribute(
      'href',
      '/finance/credit-notes/cn-draft-123456',
    )
    expect(screen.queryByText(/cn-draft/)).not.toBeInTheDocument()
    expect(screen.getByText('Damaged part')).toBeInTheDocument()
    expect(screen.getByText('Goodwill')).toBeInTheDocument()
    expect(screen.getByText(formatCurrency(12), { normalizer: (text) => text })).toBeInTheDocument()
    expect(screen.getByText(formatCurrency(5.5), { normalizer: (text) => text })).toBeInTheDocument()
  })
})

describe('InvoiceDetailPage characterization: settlement', () => {
  const card = () => screen.getByTestId('invoice-payment-card')
  const cashAmount = () => within(card()).getByLabelText(deFinance.settlement.transfer.amount)
  const paid = { id: 'pay-1', idempotencyKey: 'k', status: 'SETTLED', method: 'CASH', amount: '120.00', currency: 'EUR', externalReceiptNumber: 'K-1', externalReceiptDate: '2026-01-15', fiscalReceipts: [] }

  it('offers cash and card on an issued workshop invoice', () => {
    mockSettlement = { payment: null, rksvMode: 'REQUIRED_EXTERNAL_KASSE', siteTimezone: 'Europe/Vienna', outstanding: '120.00' }
    renderPage(makeInvoice({ status: 'ISSUED', workshop_order_id: 'wo-1' }))
    expect(settlementArgs.every((arg) => arg === 'inv-1')).toBe(true)
    expect(cashAmount()).toHaveValue('120,00')
  })

  it('shows the payment of a paid workshop invoice', () => {
    mockSettlement = {
      payment: paid,
      bankPayments: [{ id: 'pay-1', method: 'CASH', status: 'SETTLED', amount: '120.00', currency: 'EUR', bookingDate: '2026-01-15', reference: null, manual: false }],
      rksvMode: 'REQUIRED_EXTERNAL_KASSE', siteTimezone: 'Europe/Vienna', outstanding: '0.00',
    }
    renderPage(makeInvoice({ status: 'PAID', workshop_order_id: 'wo-1' }))
    expect(settlementArgs.every((arg) => arg === 'inv-1')).toBe(true)
    expect(within(card()).getByTestId('settlement-payment-details')).toHaveTextContent('Kassenbeleg K-1 vom 15.01.2026')
    expect(within(card()).queryByLabelText(deFinance.settlement.transfer.amount)).not.toBeInTheDocument()
  })

  it('fills in the API outstanding amount (not the invoice gross) after a partial credit note', () => {
    mockSettlement = { payment: null, rksvMode: 'REQUIRED_EXTERNAL_KASSE', outstanding: '100.00' }
    renderPage(makeInvoice({ status: 'ISSUED', workshop_order_id: 'wo-1' }))
    expect(cashAmount()).toHaveValue('100,00')
  })

  it('hides the payment card on a draft invoice', () => {
    mockSettlement = { payment: null, rksvMode: 'REQUIRED_EXTERNAL_KASSE', outstanding: '120.00' }
    renderPage(makeInvoice({ status: 'DRAFT', workshop_order_id: 'wo-1' }))
    expect(screen.queryByTestId('invoice-payment-card')).not.toBeInTheDocument()
  })

  it('offers cash and card on a finalized invoice without a workshop order (sales order, counter sale)', () => {
    mockSettlement = { payment: null, rksvMode: 'REQUIRED_EXTERNAL_KASSE', siteTimezone: 'Europe/Vienna', outstanding: '120.00' }
    renderPage(makeInvoice({ status: 'FINALIZED', workshop_order_id: null, sales_order_id: 'so-1' }))
    expect(cashAmount()).toHaveValue('120,00')
  })
})

describe('InvoiceDetailPage characterization: line items', () => {
  it('says that there are no lines', () => {
    renderPage(makeInvoice({ workshop_order_id: 'wo-1' }))
    expect(screen.getByText(detail.noLineItems)).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('renders each line with quantity, remaining, price, discount, tax and net', () => {
    mockCreditContext = {
      creditNotes: [],
      remainingLines: [{ originalItemId: 'a', remainingQuantity: '1.500', remainingNet: '0', remainingTax: '0', remainingGross: '0' }],
      coverageStatus: 'PARTIALLY_CREDITED',
    }
    renderPage(
      makeInvoice({
        items: [
          makeItem({ id: 'a', description: 'Plain', quantity: '2.00', unit_price: '10.00', tax_rate: 20 }),
          makeItem({ id: 'b', description: 'Percent', quantity: '1.50', unit_price: '100.00', tax_rate: 10, line_discount_type: 'PERCENTAGE', line_discount_value: '12.5' }),
          makeItem({ id: 'c', description: 'Capped', quantity: '1', unit_price: '40', tax_rate: 0, line_discount_type: 'PERCENTAGE', line_discount_value: '150' }),
          makeItem({ id: 'd', description: 'Flat', quantity: '1', unit_price: '40', tax_rate: 20, line_discount_type: 'FLAT_AMOUNT', line_discount_value: '5' }),
          makeItem({ id: 'e', description: 'Zero', quantity: '1', unit_price: '40', tax_rate: 20, line_discount_type: 'PERCENTAGE', line_discount_value: '0' }),
          makeItem({ id: 'f', description: 'Broken', quantity: 'x', unit_price: 'y', tax_rate: 20 }),
        ],
      }),
    )
    expect(workshopOrderArgs.every((arg) => arg === '')).toBe(true)
    expect(bodyRows()).toEqual([
      ['Plain', '2', '1,5 ', formatCurrency(10), '—', formatPercent(20), formatCurrency(20)],
      ['Percent', '1,5', '—', formatCurrency(100), formatPercent(12.5), formatPercent(10), formatCurrency(131.25)],
      ['Capped', '1', '—', formatCurrency(40), formatPercent(100), formatPercent(0), formatCurrency(0)],
      ['Flat', '1', '—', formatCurrency(40), `-${formatCurrency(5)}`, formatPercent(20), formatCurrency(35)],
      ['Zero', '1', '—', formatCurrency(40), '—', formatPercent(20), formatCurrency(40)],
      ['Broken', '0', '—', formatCurrency(0), '—', formatPercent(20), formatCurrency(0)],
    ])
  })
})

describe('InvoiceDetailPage: collective invoice of the counter (AUT-4537)', () => {
  const collective = makeInvoice({
    origin: 'COLLECTIVE_COUNTER',
    collective_deliveries: [
      { id: 'd-1', number: 'LS-2026-000001', date: '2026-12-03', sales_order_id: 'so-1', order_number: 'SO-2026-1001', customer_order_number: 'PO-77' },
      {
        id: 'd-2', number: 'LS-2026-000002', date: '2026-12-10', sales_order_id: 'so-2', order_number: 'SO-2026-1002',
        ordering_customer: { type: 'COMPANY', company_name: 'Muster Filiale GmbH', first_name: '', last_name: '' },
      },
    ],
    items: [
      makeItem({ id: 'a', description: 'Oil filter', delivery_id: 'd-1', net_amount: '50.00' }),
      makeItem({ id: 'b', description: 'Brake disc', delivery_id: 'd-2', net_amount: '144.00' }),
      makeItem({ id: 'c', description: 'Brake pads', delivery_id: 'd-2', net_amount: '120.00' }),
    ],
  })

  it('groups the lines under their deliveries with a sum each and links the orders', () => {
    renderPage(collective)
    const rows = bodyRows().map(([title]) => title)
    expect(rows).toEqual([
      'LS-2026-000001 · 03.12.2026 · SO-2026-1001 · Best.-Nr. Kunde PO-77',
      'Oil filter',
      'LS-2026-000002 · 10.12.2026 · SO-2026-1002 · Bestellt von Muster Filiale GmbH',
      'Brake disc',
      'Brake pads',
    ])
    const subtotal = deSales.invoices.collective.deliverySubtotal
    expect(screen.getByLabelText(`${subtotal}: ${formatCurrency(264)}`, { normalizer: (text) => text })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'SO-2026-1002' })).toHaveAttribute('href', '/sales-orders/so-2')
    expect(screen.getByText('2 Lieferungen')).toBeInTheDocument()
  })

  it.each([
    ['OWNER', ENTITY_ACTION_IDS.invoiceCreateCreditNote, ENTITY_ACTION_IDS.invoiceRequestCreditNote],
    ['SALES', ENTITY_ACTION_IDS.invoiceRequestCreditNote, ENTITY_ACTION_IDS.invoiceCreateCreditNote],
  ] as const)('AUT-4541: offers %s only the own way to a credit note', async (role, offered, other) => {
    mockRole = role
    renderPage(collective)
    expect(await findPageStep(other)).toBeNull()
    expect(await findPageStep(offered)).not.toBeNull()
  })
})

describe('InvoiceDetailPage characterization: workshop task groups', () => {
  const workshopItems = [
    makeItem({ id: 'a', description: 'Labour', quantity: '2', unit_price: '50' }),
    makeItem({ id: 'b', description: 'Oil', quantity: '1', unit_price: '20' }),
    makeItem({ id: 'c', description: 'Oil', quantity: '1', unit_price: '20' }),
    makeItem({ id: 'd', description: 'Wiper', quantity: '1', unit_price: '15' }),
  ]

  // Regression: the lines were a text while the workshop order loaded.
  it('asks for the workshop order and shows a skeleton while it loads', () => {
    mockWorkshop = { data: undefined, isLoading: true, error: null }
    const { container } = renderPage(makeInvoice({ workshop_order_id: 'wo-1', items: workshopItems }))
    expect(workshopOrderArgs.every((arg) => arg === 'wo-1')).toBe(true)
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('shows a notice and the ungrouped lines when the workshop order fails', () => {
    mockWorkshop = { data: undefined, isLoading: false, error: new Error('nope') }
    renderPage(makeInvoice({ workshop_order_id: 'wo-1', items: workshopItems.slice(0, 1) }))
    expect(screen.getByText(detail.taskGroupsFailed)).toBeInTheDocument()
    expect(bodyRows()).toEqual([['Labour', '2', formatCurrency(50), formatPercent(20), formatCurrency(100)]])
  })

  it('groups lines under matching tasks, once per line, and collects leftovers', () => {
    mockWorkshop = {
      isLoading: false,
      error: null,
      data: {
        id: 'wo-1',
        tasks: [
          {
            id: 't1',
            title: 'Service',
            lineItems: [
              { description: '  LABOUR ', qty: 2, unitPrice: 50 },
              { description: 'oil', qty: 1, unitPrice: 20 },
            ],
          },
          { id: 't2', title: 'Unmatched', lineItems: [{ description: 'Nothing', qty: 1, unitPrice: 1 }] },
          { id: 't3', title: 'No lines' },
          { id: 't4', title: 'Second oil', lineItems: [{ description: 'Oil', qty: 1, unitPrice: 20 }, { description: 'Oil', qty: 1, unitPrice: 20 }] },
        ],
      },
    }
    renderPage(makeInvoice({ workshop_order_id: 'wo-1', items: workshopItems }))
    expect(bodyRows()).toEqual([
      ['Service', formatCurrency(120)],
      ['Labour', '2', formatCurrency(50), formatPercent(20), formatCurrency(100)],
      ['Oil', '1', formatCurrency(20), formatPercent(20), formatCurrency(20)],
      ['Second oil', formatCurrency(20)],
      ['Oil', '1', formatCurrency(20), formatPercent(20), formatCurrency(20)],
      [detail.additionalItems, formatCurrency(15)],
      ['Wiper', '1', formatCurrency(15), formatPercent(20), formatCurrency(15)],
    ])
    expect(screen.getByLabelText(`${detail.taskSubtotal}: ${formatCurrency(120)}`, { normalizer: (text) => text })).toBeInTheDocument()
  })

  it('names the only task without a sum, which would repeat the total', () => {
    mockWorkshop = {
      isLoading: false,
      error: null,
      data: { id: 'wo-1', tasks: [{ id: 't1', title: 'Service', lineItems: [{ description: 'Wiper', qty: 1, unitPrice: 15 }] }] },
    }
    renderPage(makeInvoice({ workshop_order_id: 'wo-1', items: workshopItems.slice(3) }))
    expect(bodyRows()).toEqual([['Service'], ['Wiper', '1', formatCurrency(15), formatPercent(20), formatCurrency(15)]])
  })

  it('needs no heading when tasks exist but none match', () => {
    mockWorkshop = {
      isLoading: false,
      error: null,
      data: { id: 'wo-1', tasks: [{ id: 't1', title: 'Other', lineItems: [{ description: 'X', qty: 1, unitPrice: 1 }] }] },
    }
    renderPage(makeInvoice({ workshop_order_id: 'wo-1', items: workshopItems.slice(3) }))
    expect(bodyRows()).toEqual([['Wiper', '1', formatCurrency(15), formatPercent(20), formatCurrency(15)]])
  })

  it('needs no heading when the order has no tasks', () => {
    mockWorkshop = { isLoading: false, error: null, data: { id: 'wo-1', tasks: [] } }
    renderPage(makeInvoice({ workshop_order_id: 'wo-1', items: workshopItems.slice(3) }))
    expect(bodyRows()).toEqual([['Wiper', '1', formatCurrency(15), formatPercent(20), formatCurrency(15)]])
  })

  it('needs no heading when the order has no data', () => {
    renderPage(makeInvoice({ workshop_order_id: 'wo-1', items: workshopItems.slice(3) }))
    expect(bodyRows()).toEqual([['Wiper', '1', formatCurrency(15), formatPercent(20), formatCurrency(15)]])
  })
})

describe('InvoiceDetailPage characterization: totals', () => {
  it('shows net, tax, savings from line and global discounts, and total', () => {
    renderPage(
      makeInvoice({
        total_net: '80.00',
        total_tax: '16.00',
        total_gross: '96.00',
        global_discount_type: 'FLAT_AMOUNT',
        global_discount_value: '5',
        items: [
          makeItem({ quantity: '1', unit_price: '100', net_amount: '85.00', line_discount_type: 'PERCENTAGE', line_discount_value: '10' }),
        ],
      }),
    )
    expect(totalsValue('net')).toBe(formatCurrency(80))
    expect(totalsValue('tax')).toBe(formatCurrency(16))
    expect(factValue('invoice-data', detail.totals.totalSavings)).toBe(formatCurrency(-15))
    expect(totalsValue('gross')).toBe(formatCurrency(96))
  })

  const discounted = (rates: { rate: string; amount: string }[]) =>
    makeInvoice({
      total_net: '487.70',
      global_discount_type: 'FLAT_AMOUNT',
      global_discount_value: '33.33',
      invoice_discount: { subtotal: '521.03', amount: '33.33', rates },
      tax_breakdown: [
        { rate: '10.00', net: '417.50', tax: '41.75', gross: '459.25' },
        { rate: '20.00', net: '70.20', tax: '14.04', gross: '84.24' },
      ].slice(0, rates.length),
      items: [
        makeItem({
          quantity: '1',
          unit_price: '80',
          line_discount_type: 'FLAT_AMOUNT',
          line_discount_value: '5',
          net_amount: '70.20',
          net_before_invoice_discount: '75.00',
        }),
      ],
    })

  it('WHEN the invoice has an invoice discount THEN lines show their own discount only and the discount has its own row (AUT-3334)', () => {
    renderPage(discounted([{ rate: '20.00', amount: '33.33' }]))

    expect(bodyRows()[0].at(-1)).toBe(formatCurrency(75))
    expect(factValue('invoice-amounts', detail.totals.subtotal)).toBe(formatCurrency(521.03))
    expect(factValue('invoice-amounts', detail.totals.invoiceDiscount)).toBe(formatCurrency(-33.33))
    expect(totalsValue('net')).toBe(formatCurrency(487.7))
    expect(screen.queryByText(detail.totals.totalSavings)).not.toBeInTheDocument()
  })

  it('WHEN the invoice discount spans two VAT rates THEN the share of each rate is named (AUT-3334)', () => {
    renderPage(discounted([{ rate: '10.00', amount: '28.53' }, { rate: '20.00', amount: '4.80' }]))

    expect(factValue('invoice-amounts', 'davon auf 10 % USt')).toBe(formatCurrency(-28.53))
    expect(factValue('invoice-amounts', 'davon auf 20 % USt')).toBe(formatCurrency(-4.8))
  })

  it('counts a global percentage discount on the subtotal after line discounts', () => {
    renderPage(
      makeInvoice({
        global_discount_type: 'PERCENTAGE',
        global_discount_value: '50',
        items: [makeItem({ quantity: '1', unit_price: '100', net_amount: '40.00', line_discount_type: 'FLAT_AMOUNT', line_discount_value: '20' })],
      }),
    )
    expect(factValue('invoice-data', detail.totals.totalSavings)).toBe(formatCurrency(-60))
  })

  it('hides savings without discounts', () => {
    renderPage(makeInvoice({ items: [makeItem()] }))
    expect(screen.queryByText(detail.totals.totalSavings)).not.toBeInTheDocument()
    expect(screen.getByText(detail.totals.net)).toBeInTheDocument()
  })

  it('shows only the total and the legal note for a margin-scheme invoice', () => {
    renderPage(
      makeInvoice({
        tax_mode: 'MARGIN_SCHEME',
        margin_scheme_legal_note: 'Differenzbesteuerung',
        global_discount_type: 'FLAT_AMOUNT',
        global_discount_value: '5',
        items: [makeItem()],
      }),
    )
    expect(totalsValue('gross')).toBe(formatCurrency(120))
    expect(screen.getByText('Differenzbesteuerung')).toBeInTheDocument()
    expect(screen.queryByText(detail.totals.net)).not.toBeInTheDocument()
    expect(screen.queryByText(detail.totals.totalSavings)).not.toBeInTheDocument()
  })

  it('shows no card for the legal note of a margin-scheme invoice without one', () => {
    renderPage(makeInvoice({ tax_mode: 'MARGIN_SCHEME', items: [makeItem()] }))
    expect(screen.queryByTestId('invoice-amounts')).not.toBeInTheDocument()
  })
})
