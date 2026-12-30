import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import InvoiceDetailPage from './InvoiceDetailPage'
import { deSales } from '@/test/de-sales'
import enSales from '../../../../../locales/en/sales.json' with { type: 'json' }
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { changeUiLanguage } from '@/lib/i18n'
import { findPageStep, runPageStep } from '@/test/page-steps'
import { formatCurrency, formatPercent } from '@/lib/format'
import * as salesApi from '@/api/sales'
import * as invoicesApi from '@/api/invoices'
import type { Invoice } from '@/api/types'
import type { UsePdfDownloadConfig } from '@/hooks/usePdfDownload'

const mockDownload = vi.fn().mockResolvedValue(true)
let mockIsLoading = false
let capturedPdfConfig: UsePdfDownloadConfig | undefined
let mockActiveRole: FixtureRole = 'OWNER'
let mockCreditContext:
  | import('@/api/useCreditNotes').InvoiceCreditContextResponseDto
  | undefined

// Mirrors the real hook's `enabled: Boolean(invoiceId)` + '' gating so a
// regression that passes '' for a read-capable role yields no data.
const mockUseInvoiceCreditContext = vi.fn((invoiceId: string) => ({
  data: invoiceId ? mockCreditContext : undefined,
}))

vi.mock('@/hooks/usePdfDownload', () => ({
  usePdfDownload: (config?: UsePdfDownloadConfig) => {
    capturedPdfConfig = config
    return {
      download: mockDownload,
      isLoading: mockIsLoading,
      isDownloading: mockIsLoading,
    }
  },
}))

vi.mock('@/api/sales', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/sales')>()), useInvoice: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mockActiveRole) }))
vi.mock('@/api/useCreditNotes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/useCreditNotes')>()
  return {
    ...actual,
    useInvoiceCreditContext: (invoiceId: string) =>
      mockUseInvoiceCreditContext(invoiceId),
    useCreateCreditNote: () => ({ mutateAsync: vi.fn(), isPending: false }),
  }
})
vi.mock('@/api/workshop', () => ({
  useWorkshopOrder: () => ({ data: undefined, isLoading: false, error: null }),
}))
vi.mock('@/api/sales-orders', () => ({
  useSalesOrder: () => ({ data: undefined, isLoading: false, error: null }),
}))
vi.mock('@/api/invoices', () => ({
  fetchInvoicePdfGenerationError: vi.fn().mockResolvedValue(null),
}))
const mockUseInvoiceSettlement = vi.fn((_invoiceId: string | undefined) => ({ data: undefined, isLoading: false }))
let mockSites = [
  { id: 'wien', name: 'Wien' },
  { id: 'graz', name: 'Graz' },
]
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'wien' } }) }))
vi.mock('@/api/sites', () => ({
  useMySites: () => ({ data: mockSites }),
  useSetActiveSite: () => ({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false }),
}))
vi.mock('@/api/useInvoiceSettlement', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/useInvoiceSettlement')>()),
  useInvoiceSettlement: (invoiceId: string | undefined) => mockUseInvoiceSettlement(invoiceId),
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

function makeInvoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: 'inv-1',
    status: 'FINALIZED',
    customer_id: customer.id,
    customer,
    date: '2026-01-15T00:00:00.000Z',
    due_date: '2026-01-29T00:00:00.000Z',
    total_net: '100.00',
    total_tax: '19.00',
    total_gross: '119.00',
    items: [],
    invoice_number: 'RE-2026-0001',
    ...overrides,
  }
}

function makeCreditContext(
  creditNotes: import('@/api/useCreditNotes').InvoiceCreditContextResponseDto['creditNotes'],
): import('@/api/useCreditNotes').InvoiceCreditContextResponseDto {
  return { creditNotes, remainingLines: [], coverageStatus: 'NONE', requests: [] }
}

function makeCreditNote(
  overrides: Partial<
    import('@/api/useCreditNotes').InvoiceCreditContextResponseDto['creditNotes'][number]
  > = {},
) {
  return {
    id: 'cn-1',
    originalInvoiceId: 'inv-1',
    status: 'FINALIZED' as const,
    creditNumber: 'CN-2026-0001',
    date: '2026-01-20T00:00:00.000Z',
    reason: 'Returned part',
    version: 1,
    totalNet: '10.00',
    totalTax: '1.90',
    totalGross: '11.90',
    items: [],
    remainingLines: [],
    ...overrides,
  }
}

function Address() {
  const { pathname, search } = useLocation()
  return <div>{pathname + search}</div>
}

function renderPage(invoice: Invoice) {
  asMock(salesApi.useInvoice).mockReturnValue({
    data: invoice,
    isLoading: false,
    isError: false,
    error: null,
  })

  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[`/sales/invoices/${invoice.id}`]}>
        <Routes>
          <Route path="/sales/invoices/:id" element={<InvoiceDetailPage />} />
          <Route path="/sales/invoices/:id/edit" element={<div>Draft editor</div>} />
          <Route path="/settings/audit-logs" element={<Address />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('InvoiceDetailPage draft routing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockActiveRole = 'OWNER'
    mockCreditContext = undefined
  })

  afterEach(() => {
    cleanup()
  })

  it('redirects sales-order drafts to the edit route', () => {
    renderPage(
      makeInvoice({
        status: 'DRAFT',
        invoice_number: undefined,
        sales_order_id: 'so-1',
      }),
    )

    expect(screen.getByText('Draft editor')).toBeInTheDocument()
  })

  it('stays on detail when cached invoice is FINALIZED with an RE number', () => {
    renderPage(
      makeInvoice({
        sales_order_id: 'so-1',
        status: 'FINALIZED',
        invoice_number: 'RE-2026-0001',
      }),
    )

    expect(screen.getByRole('heading', { name: 'RE-2026-0001' })).toBeInTheDocument()
    expect(screen.queryByText('Draft editor')).not.toBeInTheDocument()
  })
})

describe('InvoiceDetailPage download action', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockIsLoading = false
    capturedPdfConfig = undefined
  })

  afterEach(() => {
    cleanup()
  })

  it('configures usePdfDownload and triggers download when clicking Download PDF', async () => {
    const invoice = makeInvoice({
      id: 'inv-123',
      invoice_number: 'RE-2026-0042',
      status: 'FINALIZED',
    })
    renderPage(invoice)

    expect(await findPageStep(ENTITY_ACTION_IDS.invoiceDownloadPdf)).not.toHaveAttribute('aria-disabled')
    expect(screen.queryByRole('button', { name: /print/i })).not.toBeInTheDocument()

    await runPageStep(ENTITY_ACTION_IDS.invoiceDownloadPdf)
    await waitFor(() => expect(mockDownload).toHaveBeenCalledTimes(1))

    expect(capturedPdfConfig).toBeDefined()
    const resolvedPostUrl =
      typeof capturedPdfConfig?.postUrl === 'function'
        ? capturedPdfConfig.postUrl()
        : capturedPdfConfig?.postUrl
    const resolvedGetUrl =
      typeof capturedPdfConfig?.getUrl === 'function'
        ? capturedPdfConfig.getUrl()
        : capturedPdfConfig?.getUrl
    const resolvedFilename =
      typeof capturedPdfConfig?.filename === 'function'
        ? capturedPdfConfig.filename()
        : capturedPdfConfig?.filename

    expect(resolvedPostUrl).toBe('/api/invoices/inv-123/pdf')
    expect(resolvedGetUrl).toBe('/api/invoices/inv-123/pdf')
    expect(resolvedFilename).toBe('invoice_re_2026_0042.pdf')
    expect(capturedPdfConfig?.messages?.generating).toBe(deSales.invoices.detail.generatingPdf)
    expect(capturedPdfConfig?.messages?.success).toBe(deSales.invoices.detail.pdfSuccess)
    expect(capturedPdfConfig?.messages?.errorFallback).toBe(deSales.invoices.detail.pdfError)

    await capturedPdfConfig?.checkGenerationFailed?.()
    expect(invoicesApi.fetchInvoicePdfGenerationError).toHaveBeenCalledWith('inv-123')
  })

  it('WHEN an invoice PDF is generated in EN THEN the in-progress toast shows the translated generatingPdf message', async () => {
    await changeUiLanguage('en')
    renderPage(
      makeInvoice({
        id: 'inv-123',
        invoice_number: 'RE-2026-0042',
        status: 'FINALIZED',
      }),
    )

    expect(capturedPdfConfig?.messages?.generating).toBe(enSales.invoices.detail.generatingPdf)
    expect(capturedPdfConfig?.messages?.generating).not.toBe('Generating PDF in the background...')
  })

  it('renders disabled state with Generating... while downloading', async () => {
    mockIsLoading = true
    const invoice = makeInvoice({
      id: 'inv-123',
      invoice_number: 'RE-2026-0042',
      status: 'FINALIZED',
    })
    renderPage(invoice)

    const step = await findPageStep(ENTITY_ACTION_IDS.invoiceDownloadPdf)
    expect(step).toHaveTextContent(deSales.invoices.detail.generatingPdf)
    expect(step).toHaveAttribute('aria-disabled', 'true')
  })
})

describe('InvoiceDetailPage credit notes read scope (AUT-911)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockIsLoading = false
    capturedPdfConfig = undefined
    mockCreditContext = makeCreditContext([makeCreditNote()])
  })

  afterEach(() => {
    cleanup()
    mockActiveRole = 'OWNER'
    mockCreditContext = undefined
  })

  it.each([
    { role: 'ADMIN' as const, shown: true },
    { role: 'ACCOUNTING' as const, shown: false },
    { role: 'SALES' as const, shown: false },
  ])('offers the change history of the invoice to $role: $shown', async ({ role, shown }) => {
    mockActiveRole = role
    renderPage(makeInvoice({ status: 'FINALIZED' }))

    const step = await findPageStep(ENTITY_ACTION_IDS.invoiceAuditHistory)
    expect(step !== null).toBe(shown)
    if (!step) return
    fireEvent.click(step)
    expect(await screen.findByText('/settings/audit-logs?filter_entityType=Invoice&filter_entityId=inv-1')).toBeInTheDocument()
  })

  it.each([
    { role: 'SALES' as const, listShown: true, createShown: false },
    { role: 'OWNER' as const, listShown: true, createShown: true },
    { role: 'ADMIN' as const, listShown: true, createShown: true },
    { role: 'TECH' as const, listShown: false, createShown: false },
  ])(
    'fetches the credit context with the invoice id for $role only when read-scoped',
    async ({ role, listShown, createShown }) => {
      mockActiveRole = role
      renderPage(makeInvoice({ status: 'FINALIZED' }))

      expect(mockUseInvoiceCreditContext).toHaveBeenCalledWith(
        listShown ? 'inv-1' : '',
      )

      const heading = screen.queryByText(
        deSales.invoices.detail.relatedCreditNotes,
      )
      if (listShown) {
        expect(heading).toBeInTheDocument()
        expect(screen.getByText('CN-2026-0001')).toBeInTheDocument()
      } else {
        expect(heading).not.toBeInTheDocument()
      }

      expect((await findPageStep(ENTITY_ACTION_IDS.invoiceCreateCreditNote)) !== null).toBe(createShown)
    },
  )
})

describe('InvoiceDetailPage loading vs 404 (AUT-1089)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockIsLoading = false
  })

  afterEach(() => {
    cleanup()
  })

  // Regression guard: in React Query v5, an unsettled query waiting on auth/fetch has isPending=true and isLoading=false.
  it('shows loading skeleton and never notFound while invoice query is pending with isLoading=false', async () => {
    asMock(salesApi.useInvoice).mockReturnValue({
      data: undefined,
      isPending: true,
      isLoading: false,
      isError: false,
      error: null,
    })

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/sales/invoices/inv-1']}>
          <Routes>
            <Route path="/sales/invoices/:id" element={<InvoiceDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.queryByText(deSales.invoices.detail.notFound)).not.toBeInTheDocument()
    expect(await screen.findByRole('status')).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByText(deSales.invoices.detail.notFound)).not.toBeInTheDocument()
  })

  it('shows notFound when the invoice query settles with 404', () => {
    const err404 = Object.assign(new Error('Not found'), { status: 404 })
    asMock(salesApi.useInvoice).mockReturnValue({
      data: undefined,
      isPending: false,
      isLoading: false,
      isError: true,
      error: err404,
    })

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/sales/invoices/missing']}>
          <Routes>
            <Route path="/sales/invoices/:id" element={<InvoiceDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByText(deSales.invoices.detail.notFound)).toBeInTheDocument()
  })

  it.each([
    {
      name: 'partially paid 50 of 120',
      invoice: makeInvoice({
        status: 'ISSUED',
        invoice_number: 'RE-2026-0003',
        total_gross: '120.00',
        paid_amount: '50.00',
        outstanding_amount: '70.00',
      }),
      expectedBadge: 'Teilweise bezahlt',
      expected: { gross: 120, paid: 50, outstanding: 70 },
    },
    {
      name: 'fully paid invoice',
      invoice: makeInvoice({
        status: 'PAID',
        invoice_number: 'RE-2026-0005',
        total_gross: '120.00',
        paid_amount: '120.00',
        outstanding_amount: '0.00',
      }),
      expectedBadge: null,
      // Gross says it all: nothing is open.
      expected: { gross: 120, paid: 120 },
    },
    {
      name: 'unpaid invoice after credit note',
      invoice: makeInvoice({
        status: 'ISSUED',
        invoice_number: 'RE-2026-0004',
        total_gross: '120.00',
        paid_amount: '0.00',
        outstanding_amount: '90.00',
        credited_amount: '30.00',
      }),
      expectedBadge: null,
      expected: { gross: 120, credited: -30, outstanding: 90 },
    },
    {
      name: 'draft invoice omits paid and outstanding',
      invoice: makeInvoice({
        status: 'DRAFT',
        invoice_number: null,
        draft_number: 'RE-D-1042',
        total_gross: '120.00',
      }),
      expectedBadge: null,
      expected: { gross: 120 },
    },
  ])(
    'renders paid/outstanding amounts and partial badge for $name',
    ({ invoice, expectedBadge, expected }) => {
      asMock(salesApi.useInvoice).mockReturnValue({
        data: invoice,
        isLoading: false,
        isPending: false,
        isError: false,
        error: null,
      })

      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      render(
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={['/sales/invoices/inv-1']}>
            <Routes>
              <Route path="/sales/invoices/:id" element={<InvoiceDetailPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      )

      if (expectedBadge) {
        expect(screen.getByText(expectedBadge)).toBeInTheDocument()
      } else {
        expect(screen.queryByText(deSales.invoices.paymentState.partiallyPaid)).not.toBeInTheDocument()
      }

      const amounts: Partial<Record<string, number>> = expected
      for (const line of ['gross', 'credited', 'paid', 'outstanding']) {
        const shown = screen.queryByTestId(`invoice-total-${line}`)
        const amount = amounts[line]
        if (amount !== undefined) expect(shown?.querySelector('dd')?.textContent).toBe(formatCurrency(amount))
        else expect(shown, line).not.toBeInTheDocument()
      }
    },
  )
})

/** Label and amount of a VAT rate in the totals bar. */
const vatLine = (rate: string) => screen.getByTestId(`invoice-total-tax-${rate}`).textContent

describe('InvoiceDetailPage per-rate VAT breakdown and payment terms (AUT-1094)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    mockIsLoading = false
    mockActiveRole = 'OWNER'
    mockCreditContext = undefined
    await changeUiLanguage('de')
  })

  afterEach(async () => {
    await changeUiLanguage('de')
    cleanup()
  })

  // AUT-1094 S1 & S2: issued multi-rate invoice shows per-rate VAT block and payment terms in DE & EN
  it('shows per-rate VAT rows matching tax_breakdown and payment terms alongside due date in DE', () => {
    const invoice = makeInvoice({
      status: 'ISSUED',
      total_net: '60.18',
      total_tax: '9.02',
      total_gross: '69.20',
      payment_terms: {
        days: 14,
        text: 'Zahlbar innerhalb von 14 Tagen ohne Abzug.',
      },
      tax_breakdown: [
        { rate: '10.00', net: '30.12', tax: '3.01', gross: '33.13' },
        { rate: '20.00', net: '30.06', tax: '6.01', gross: '36.07' },
      ],
    } as Partial<Invoice>)

    renderPage(invoice)

    expect(screen.getByText('Zahlungsbedingungen')).toBeInTheDocument()
    expect(screen.getByText('Zahlbar innerhalb von 14 Tagen ohne Abzug.')).toBeInTheDocument()
    expect(vatLine('10.00')).toMatch(/^USt 10 % \(Netto €\s30,12\)€\s3,01$/)
    expect(vatLine('20.00')).toMatch(/^USt 20 % \(Netto €\s30,06\)€\s6,01$/)
    expect(within(screen.getByTestId('invoice-amounts')).getByText(deSales.invoices.detail.totals.taxTotal).nextSibling).toHaveTextContent(/€\s*9,02/)
  })

  it('shows per-rate VAT breakdown and payment terms in EN', async () => {
    await changeUiLanguage('en')
    const invoice = makeInvoice({
      status: 'ISSUED',
      total_net: '60.18',
      total_tax: '9.02',
      total_gross: '69.20',
      payment_terms: {
        days: 14,
        text: 'Payable within 14 days.',
      },
      tax_breakdown: [
        { rate: '10.00', net: '30.12', tax: '3.01', gross: '33.13' },
        { rate: '20.00', net: '30.06', tax: '6.01', gross: '36.07' },
      ],
    } as Partial<Invoice>)

    renderPage(invoice)

    expect(screen.getByText('Payment terms')).toBeInTheDocument()
    expect(screen.getByText('Payable within 14 days.')).toBeInTheDocument()
    expect(vatLine('10.00')).toMatch(/^VAT 10\s?% \(net €\s30,12\)€\s3,01$/)
    expect(vatLine('20.00')).toMatch(/^VAT 20\s?% \(net €\s30,06\)€\s6,01$/)
  })

  // AUT-1094 S3 & Anti-criterion: uses frozen tax_breakdown from API, never recomputes from line items
  it('renders frozen pre-1087 tax_breakdown without recomputing from line items', () => {
    const invoice = makeInvoice({
      status: 'ISSUED',
      total_net: '60.18',
      total_tax: '9.00',
      total_gross: '69.18',
      items: [
        { id: 'l1', description: 'A', quantity: '1', unit_price: '10.02', tax_rate: 20 },
        { id: 'l2', description: 'B', quantity: '1', unit_price: '10.02', tax_rate: 20 },
        { id: 'l3', description: 'C', quantity: '1', unit_price: '10.02', tax_rate: 20 },
      ],
      tax_breakdown: [
        { rate: '20.00', net: '30.06', tax: '6.00', gross: '36.06' },
      ],
    } as Partial<Invoice>)

    renderPage(invoice)

    // One rate: its net amount is the net amount of the bar.
    expect(vatLine('20.00')).toMatch(/^USt 20 %€\s6,00$/)
  })

  // AUT-1094 S4: draft workshop invoice shows per-rate VAT breakdown
  it('renders per-rate VAT breakdown for DRAFT invoices', () => {
    const invoice = makeInvoice({
      status: 'DRAFT',
      invoice_number: null,
      draft_number: 'RE-D-1042',
      workshop_order_id: 'wo-1',
      total_net: '60.18',
      total_tax: '9.02',
      total_gross: '69.20',
      tax_breakdown: [
        { rate: '10.00', net: '30.12', tax: '3.01', gross: '33.13' },
        { rate: '20.00', net: '30.06', tax: '6.01', gross: '36.07' },
      ],
    } as Partial<Invoice>)

    renderPage(invoice)

    expect(vatLine('10.00')).toMatch(/€\s3,01$/)
    expect(vatLine('20.00')).toMatch(/€\s6,01$/)
  })

  it('omits per-rate VAT breakdown for MARGIN_SCHEME invoices', () => {
    const invoice = makeInvoice({
      status: 'ISSUED',
      tax_mode: 'MARGIN_SCHEME',
      total_net: '15000.00',
      total_tax: '0.00',
      total_gross: '15000.00',
      tax_breakdown: [],
    } as Partial<Invoice>)

    renderPage(invoice)

    expect(screen.getByTestId('invoice-total-gross')).toBeInTheDocument()
    expect(screen.queryByTestId(/^invoice-total-tax/)).not.toBeInTheDocument()
  })

  it('hides the line VAT rate column for MARGIN_SCHEME invoices (AUT-1709)', () => {
    renderPage(
      makeInvoice({
        status: 'ISSUED',
        tax_mode: 'MARGIN_SCHEME',
        items: [
          { id: 'i1', description: 'Volvo V60', quantity: '1', unit_price: '24990.00', tax_rate: 20 },
        ],
      } as Partial<Invoice>),
    )

    expect(screen.getByText('Volvo V60')).toBeInTheDocument()
    expect(screen.queryByText(formatPercent(20))).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'USt.' })).not.toBeInTheDocument()
  })

  it('keeps the line VAT rate column for standard invoices (AUT-1709)', () => {
    renderPage(
      makeInvoice({
        status: 'ISSUED',
        items: [{ id: 'i1', description: 'Bremsscheiben', quantity: '1', unit_price: '80.00', tax_rate: 20 }],
      } as Partial<Invoice>),
    )

    expect(screen.getByText(formatPercent(20))).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'USt.' })).toBeInTheDocument()
  })

  // AUT-1109: nothing of a line may be lost on a narrow screen. The lines turn into cards there instead of scrolling.
  it('names every value of a line for the phone card', () => {
    renderPage(
      makeInvoice({
        items: [
          {
            id: 'item-1',
            description: 'Bremsscheiben vorne',
            quantity: '2',
            unit_price: '80.00',
            line_discount_type: 'PERCENTAGE',
            line_discount_value: '10',
            tax_rate: 20,
          },
        ],
      }),
    )

    const columns = deSales.invoices.detail.columns
    const cells = screen.getAllByRole('cell').map((cell) => [cell.getAttribute('data-label'), cell.textContent])
    expect(cells).toEqual([
      [`${columns.description}:`, 'Bremsscheiben vorne'],
      [`${columns.qty}:`, '2'],
      [`${columns.unitPrice}:`, formatCurrency(80)],
      [`${columns.discount}:`, formatPercent(10)],
      [`${columns.tax}:`, formatPercent(20)],
      [`${columns.total}:`, formatCurrency(144)],
    ])
    expect(screen.queryByRole('region', { name: 'Scrollbare Tabelle' })).not.toBeInTheDocument()
  })
})

describe('InvoiceDetailPage site gating (AUT-2848)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockActiveRole = 'ACCOUNTING'
    mockCreditContext = undefined
    mockSites = [
      { id: 'wien', name: 'Wien' },
      { id: 'graz', name: 'Graz' },
    ]
  })

  afterEach(() => {
    cleanup()
  })

  it.each([
    { name: 'the active site', siteId: 'wien', siteName: 'Wien', member: true, notice: null, switchButton: false, reads: true },
    { name: 'another site with access', siteId: 'graz', siteName: 'Graz', member: true, notice: 'Gehört zu Graz', switchButton: true, reads: false },
    { name: 'another site without access', siteId: 'linz', siteName: 'Linz', member: false, notice: 'Kein Zugriff auf den Standort', switchButton: false, reads: false },
  ])('an invoice of $name: notice, switch and settlement read', ({ siteId, siteName, member, notice, switchButton, reads }) => {
    mockSites = member ? mockSites : [{ id: 'wien', name: 'Wien' }]
    renderPage(makeInvoice({ site_id: siteId, site: { name: siteName } }))

    const shown = screen.queryByTestId('invoice-other-site-notice')
    if (notice) expect(shown).toHaveTextContent(notice)
    else expect(shown).toBeNull()
    expect(screen.queryByRole('button', { name: /wechseln/ }) !== null).toBe(switchButton)
    // The settlement read is site-bound: it must not run for an invoice of another site.
    expect(mockUseInvoiceSettlement.mock.calls.some(([id]) => id === 'inv-1')).toBe(reads)
  })
})

describe('InvoiceDetailPage, amounts without VAT (AUT-4550)', () => {
  afterEach(cleanup)

  it.each([
    ['money paid for the customer', 'pass_through_total', 'passThrough'],
    ['the vehicle registration tax', 'nova_total', 'nova'],
  ] as const)('shows %s on its own, not in the VAT table or the net amount', (_name, field, label) => {
    renderPage(
      makeInvoice({
        status: 'FINALIZED',
        total_net: '10180.00',
        total_tax: '1900.00',
        total_gross: '12080.00',
        tax_breakdown: [{ rate: '19.00', net: '10000.00', tax: '1900.00', gross: '11900.00' }],
        [field]: '180.00',
      }),
    )

    const totals = deSales.invoices.detail.totals
    const row = (label: string) => screen.getByText(label).parentElement?.textContent
    expect(row(totals.net)).toBe(`${totals.net}${formatCurrency(10000)}`)
    expect(row(totals[label])).toBe(`${totals[label]}${formatCurrency(180)}`)
    expect(screen.queryByText(/^0 % USt/)).toBeNull()
  })
})

