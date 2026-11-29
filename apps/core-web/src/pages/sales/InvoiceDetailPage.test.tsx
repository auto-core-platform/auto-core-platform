import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import InvoiceDetailPage from './InvoiceDetailPage'
import { deSales } from '@/test/de-sales'
import enSales from '../../../../../locales/en/sales.json' with { type: 'json' }
import { changeUiLanguage } from '@/lib/i18n'
import { formatCurrency } from '@/lib/format'
import * as salesApi from '@/api/sales'
import * as invoicesApi from '@/api/invoices'
import type { Invoice } from '@/api/types'
import type { UsePdfDownloadConfig } from '@/hooks/usePdfDownload'

const mockDownload = vi.fn().mockResolvedValue(true)
let mockIsLoading = false
let capturedPdfConfig: UsePdfDownloadConfig | undefined
let mockActiveRole = 'OWNER'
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

vi.mock('@/api/sales')
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { activeRole: mockActiveRole } }),
}))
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
vi.mock('@/api/invoices', () => ({
  fetchInvoicePdfGenerationError: vi.fn().mockResolvedValue(null),
}))
vi.mock('@/api/useInvoiceSettlement', () => ({
  useInvoiceSettlement: () => ({ data: undefined, isLoading: false }),
  useRecordSettlement: () => ({ mutate: vi.fn(), isPending: false }),
  useReconcileSettlement: () => ({ mutate: vi.fn(), isPending: false }),
  useCancelFiscalReceipt: () => ({ mutate: vi.fn(), isPending: false }),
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
  return { creditNotes, remainingLines: [], coverageStatus: 'NONE' }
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

    const downloadButton = screen.getByRole('button', { name: deSales.invoices.detail.downloadPdf })
    expect(downloadButton).toBeInTheDocument()
    expect(downloadButton).not.toBeDisabled()
    expect(screen.queryByRole('button', { name: /print/i })).not.toBeInTheDocument()

    fireEvent.click(downloadButton)
    expect(mockDownload).toHaveBeenCalledTimes(1)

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

  it('renders disabled state with Generating... while downloading', () => {
    mockIsLoading = true
    const invoice = makeInvoice({
      id: 'inv-123',
      invoice_number: 'RE-2026-0042',
      status: 'FINALIZED',
    })
    renderPage(invoice)

    const generatingButton = screen.getByRole('button', {
      name: new RegExp(deSales.invoices.detail.generatingPdf, 'i'),
    })
    expect(generatingButton).toBeInTheDocument()
    expect(generatingButton).toBeDisabled()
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
    { role: 'SALES', listShown: true, createShown: false },
    { role: 'OWNER', listShown: true, createShown: true },
    { role: 'ADMIN', listShown: true, createShown: true },
    { role: 'TECH', listShown: false, createShown: false },
  ])(
    'fetches the credit context with the invoice id for $role only when read-scoped',
    ({ role, listShown, createShown }) => {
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

      const createButton = screen.queryByRole('button', {
        name: deSales.invoices.detail.creditNote,
      })
      if (createShown) {
        expect(createButton).toBeInTheDocument()
      } else {
        expect(createButton).not.toBeInTheDocument()
      }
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
    expect(await screen.findByText(deSales.invoices.detail.loading)).toBeInTheDocument()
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
      hasPaidRow: true,
      expectedPaid: formatCurrency(50),
      expectedOutstanding: formatCurrency(70),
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
      hasPaidRow: true,
      expectedPaid: formatCurrency(120),
      expectedOutstanding: formatCurrency(0),
    },
    {
      name: 'unpaid invoice after credit note',
      invoice: makeInvoice({
        status: 'ISSUED',
        invoice_number: 'RE-2026-0004',
        total_gross: '120.00',
        paid_amount: '0.00',
        outstanding_amount: '90.00',
      }),
      expectedBadge: null,
      hasPaidRow: true,
      expectedPaid: formatCurrency(0),
      expectedOutstanding: formatCurrency(90),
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
      hasPaidRow: false,
      expectedPaid: null,
      expectedOutstanding: null,
    },
  ])(
    'renders paid/outstanding amounts and partial badge for $name',
    ({ invoice, expectedBadge, hasPaidRow, expectedPaid, expectedOutstanding }) => {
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

      const totalsContainer = screen.getAllByText(deSales.invoices.detail.totals.total).at(-1)!.parentElement!.parentElement!
      if (hasPaidRow) {
        const paidLabel = within(totalsContainer).getByText(deSales.invoices.detail.totals.paid)
        const outstandingLabel = within(totalsContainer).getByText(deSales.invoices.detail.totals.outstanding)
        expect(paidLabel.parentElement?.textContent).toContain(expectedPaid!)
        expect(outstandingLabel.parentElement?.textContent).toContain(expectedOutstanding!)
      } else {
        expect(within(totalsContainer).queryByText(deSales.invoices.detail.totals.outstanding)).not.toBeInTheDocument()
      }
    },
  )
})

