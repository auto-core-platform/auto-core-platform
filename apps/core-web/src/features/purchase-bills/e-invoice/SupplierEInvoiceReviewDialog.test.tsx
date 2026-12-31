import { act, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import { fetchWithAuth } from '@/api/client'
import type { SupplierEInvoiceDetail } from '@/api/supplier-e-invoices'
import { ENTITY_ACTION_IDS as ids } from '@/features/actions/entity-action'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { triggerBlobDownload } from '@/lib/download'
import { registerGermanUiForTests } from '@/test/german-ui'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import deErrors from '../../../../../../locales/de/errors.json'
import de from '../../../../../../locales/de/finance.json'
import { attachableBill, receipt } from './receipt.fixture'
import { SupplierEInvoiceReviewDialog } from './SupplierEInvoiceReviewDialog'

registerGermanUiForTests()

const session = vi.hoisted(() => ({ role: 'ADMIN' as FixtureRole }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(session.role) }
})
vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/api/vendors', () => {
  const vendors = [
    { id: 'vendor-1', name: 'Teile Beispiel GmbH', is_active: true },
    { id: 'vendor-2', name: 'Teile Beispiel Filiale', is_active: true },
  ]
  return { useVendors: () => ({ data: { data: vendors } }), useVendor: () => ({ data: undefined }) }
})
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const texts = de.purchaseBills.eInvoice
const request = vi.mocked(fetchWithAuth)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function Address() {
  return <p data-testid="address">{useLocation().pathname}</p>
}

/** The server answers with `forVendor` once the other supplier was chosen. */
async function openReview(change: Partial<SupplierEInvoiceDetail>, forVendor: Partial<SupplierEInvoiceDetail> = {}) {
  request.mockImplementation(async (url, init) => {
    if (init?.method === 'POST') return json({ purchaseInvoiceId: 'bill-9' }, 201)
    return json(receipt(String(url).includes('?vendorId=vendor-2') ? { ...change, ...forVendor } : change))
  })
  renderWithQueryClient(
    <MemoryRouter>
      <Address />
      <SupplierEInvoiceReviewDialog receiptId="receipt-1" onClose={vi.fn()} />
    </MemoryRouter>,
  )
  await screen.findByText('RE-4302')
}

const createButton = () => screen.getByRole('button', { name: texts.actions.createDraft })
const vendorField = () => screen.getByLabelText(de.columns.vendor)
const posted = () =>
  request.mock.calls
    .filter(([, init]) => init?.method === 'POST')
    .map(([url, init]) => ({ url: String(url), body: JSON.parse(String(init?.body)) as unknown }))

async function chooseVendor(name: string) {
  fireEvent.click(vendorField())
  // The seller of the file can have the same name.
  fireEvent.click(await screen.findByText(name, { selector: '[cmdk-item]' }))
}

describe('checking a received e-invoice (AUT-4302)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    session.role = 'ADMIN'
  })

  it('WHEN one supplier fits THEN it is filled in and the draft opens after creating it', async () => {
    await openReview({})

    expect(vendorField()).toHaveTextContent('Teile Beispiel GmbH')
    fireEvent.click(createButton())

    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('/purchase-bills/bill-9'))
    expect(posted()).toEqual([
      { url: '/api/supplier-e-invoices/receipt-1/draft', body: { vendorId: 'vendor-1', confirm: [] } },
    ])
  })

  it.each([
    ['NONE', texts.review.vendorNone],
    ['SEVERAL', texts.review.vendorSeveral],
  ] as const)('WHEN the suggestion is %s THEN no supplier is filled in and nothing can be created', async (vendorSuggestion, hint) => {
    await openReview({ vendorSuggestion, suggestedVendorId: null })

    expect(vendorField()).toHaveTextContent(de.purchaseInvoices.vendorCombobox.placeholder)
    expect(screen.getByText(hint)).toBeInTheDocument()
    expect(createButton()).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(texts.blocked.vendor)
  })

  it('WHEN another supplier is chosen THEN its warnings and confirmations count', async () => {
    await openReview(
      { vendorSuggestion: 'SEVERAL', suggestedVendorId: null },
      {
        sellerMismatch: { fileVatId: 'ATU12345678', vendorVatId: 'ATU87654321' },
        bankMismatch: { vendorIban: 'AT** **** 1111', unknownIbans: ['AT** **** 2222'] },
        draftConfirmations: ['SELLER_MISMATCH', 'PREPAID_AMOUNT'],
        prepaidAmount: '20.00',
        payableAmount: '100.00',
      },
    )
    await chooseVendor('Teile Beispiel Filiale')

    const mismatch = await screen.findByLabelText(texts.confirm.SELLER_MISMATCH)
    expect(screen.getByText(/ATU87654321/)).toBeInTheDocument()
    expect(screen.getByText(/AT\*\* \*\*\*\* 2222/)).toBeInTheDocument()
    expect(createButton()).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(texts.blocked.confirm)

    fireEvent.click(mismatch)
    expect(createButton()).toBeDisabled()
    fireEvent.click(screen.getByLabelText(texts.confirm.PREPAID_AMOUNT))
    fireEvent.click(createButton())

    await waitFor(() =>
      expect(posted()[0]?.body).toEqual({ vendorId: 'vendor-2', confirm: ['SELLER_MISMATCH', 'PREPAID_AMOUNT'] }),
    )
  })

  it.each([
    ['cannot take the file', false],
    ['can take the file', true],
  ])('WHEN the chosen supplier has a bill that %s THEN the supplier can be changed again', async (_, attachable) => {
    await openReview(
      {},
      {
        existingBill: {
          id: 'bill-7',
          vendorId: 'vendor-2',
          vendorName: 'Teile Beispiel Filiale',
          vendorInvoiceNumber: 'RE-4302',
          status: 'DRAFT',
          invoiceDate: '2026-12-02',
          totalAmount: '118.00',
          attachable,
        },
      },
    )
    await chooseVendor('Teile Beispiel Filiale')
    await waitFor(() => expect(screen.queryByRole('button', { name: texts.actions.createDraft })).not.toBeInTheDocument())

    await chooseVendor('Teile Beispiel GmbH')
    await waitFor(() => expect(createButton()).toBeEnabled())
    expect(vendorField()).toHaveTextContent('Teile Beispiel GmbH')
  })

  it('WHEN the bill was entered by hand THEN both are shown side by side before attaching', async () => {
    await openReview({ existingBill: attachableBill })

    const compare = within(screen.getByRole('region', { name: texts.attach.compare }))
    expect(compare.getByText('01.12.2026')).toBeInTheDocument()
    expect(compare.getByText('02.12.2026')).toBeInTheDocument()
    expect(compare.getByText(/Differenz: .*2,00/)).toBeInTheDocument()
    expect(compare.getByText(new RegExp(texts.attach.final))).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: texts.actions.attach }))
    await waitFor(() =>
      expect(posted()).toEqual([
        {
          url: '/api/supplier-e-invoices/receipt-1/attach',
          body: { vendorId: 'vendor-1', confirm: [], purchaseInvoiceId: 'bill-7' },
        },
      ]),
    )
  })

  it.each([
    ['LINES_MISSING', texts.contentReason.LINES_MISSING],
    ['PURCHASE_INVOICE_DATE_OUT_OF_RANGE', deErrors.codes.PURCHASE_INVOICE_DATE_OUT_OF_RANGE],
  ])('WHEN the content cannot become a bill because of %s THEN the reason stands there in words', async (ruleId, reason) => {
    await openReview({ findings: [{ code: 'CONTENT_UNSUPPORTED', severity: 'error', ruleId }] })

    expect(screen.getByText(`(${reason})`)).toBeInTheDocument()
  })

  it('WHEN the file is a credit note THEN only the explanation is shown', async () => {
    await openReview({ findings: [{ code: 'CREDIT_NOTE', severity: 'error' }] })

    expect(screen.getByText(texts.finding.CREDIT_NOTE)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: texts.actions.createDraft })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: texts.actions.recheck })).not.toBeInTheDocument()
  })
})

describe('checking the file of an e-invoice again (AUT-4302)', () => {
  const recheckButton = () => screen.getByRole('button', { name: texts.actions.recheck })
  const pending = { status: 'VALIDATION_PENDING', hasContent: false } as const

  beforeEach(() => {
    vi.clearAllMocks()
    session.role = 'ADMIN'
  })

  it('WHEN the check succeeds THEN the dialog shows the new state', async () => {
    await openReview(pending)
    request.mockImplementation(async () => json(receipt({})))
    fireEvent.click(recheckButton())

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(texts.actions.rechecked))
    expect(request).toHaveBeenCalledWith('/api/supplier-e-invoices/receipt-1/validate', { method: 'POST' })
    await waitFor(() => expect(createButton()).toBeEnabled())
    expect(screen.queryByRole('button', { name: texts.actions.recheck })).not.toBeInTheDocument()
  })

  it('WHEN the file was checked a moment ago THEN the message says to wait', async () => {
    await openReview(pending)
    request.mockImplementation(async (_url, init) =>
      init?.method === 'POST'
        ? json({ statusCode: 409, code: 'SUPPLIER_E_INVOICE_CHECK_TOO_SOON', message: 'too soon' }, 409)
        : json(receipt(pending)),
    )
    fireEvent.click(recheckButton())

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deErrors.codes.SUPPLIER_E_INVOICE_CHECK_TOO_SOON))
    expect(toast.success).not.toHaveBeenCalled()
    await waitFor(() => expect(recheckButton()).toBeEnabled())
  })
})

describe('e-invoice review in Cmd+K (AUT-4302)', () => {
  const openPalette = () => {
    const { result } = renderHook(() => useMountedPageActions())
    return {
      offered: () => result.current.map((item) => item.id),
      select: (id: string) => act(() => result.current.find((item) => item.id === id)?.onSelect()),
    }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    session.role = 'ADMIN'
  })

  it('WHEN a confirmation is open THEN the step is offered only after ticking it, and not while it runs', async () => {
    const palette = openPalette()
    await openReview({ draftConfirmations: ['PREPAID_AMOUNT'], prepaidAmount: '20.00', payableAmount: '100.00' })
    // The file is XML itself, so there is no second download.
    await waitFor(() => expect(palette.offered()).toEqual([ids.supplierEInvoiceDownloadOriginal]))

    fireEvent.click(screen.getByLabelText(texts.confirm.PREPAID_AMOUNT))
    await waitFor(() => expect(palette.offered()).toContain(ids.supplierEInvoiceCreateDraft))

    request.mockImplementation(() => new Promise<Response>(() => {}))
    palette.select(ids.supplierEInvoiceCreateDraft)
    await waitFor(() => expect(palette.offered()).not.toContain(ids.supplierEInvoiceCreateDraft))
    expect(posted()).toEqual([
      { url: '/api/supplier-e-invoices/receipt-1/draft', body: { vendorId: 'vendor-1', confirm: ['PREPAID_AMOUNT'] } },
    ])
  })

  it.each<[string, Partial<SupplierEInvoiceDetail>, string, string]>([
    ['attach', { existingBill: attachableBill }, ids.supplierEInvoiceAttach, 'attach'],
    ['check again', { status: 'VALIDATION_PENDING', hasContent: false }, ids.supplierEInvoiceRecheck, 'validate'],
  ])('WHEN the step is %s THEN it is offered and runs', async (_, change, actionId, path) => {
    const palette = openPalette()
    await openReview(change)
    await waitFor(() => expect(palette.offered()).toContain(actionId))
    expect(palette.offered()).not.toContain(ids.supplierEInvoiceCreateDraft)

    palette.select(actionId)
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    const urls = request.mock.calls.filter(([, init]) => init?.method === 'POST').map(([url]) => url)
    expect(urls).toEqual([`/api/supplier-e-invoices/receipt-1/${path}`])
  })

  it('WHEN the file is a PDF with XML THEN both downloads are offered', async () => {
    const palette = openPalette()
    await openReview({ filename: 'rechnung.pdf', mediaType: 'application/pdf' })
    await waitFor(() =>
      expect(palette.offered()).toEqual(
        expect.arrayContaining([ids.supplierEInvoiceDownloadOriginal, ids.supplierEInvoiceDownloadXml]),
      ),
    )

    palette.select(ids.supplierEInvoiceDownloadXml)
    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalledWith(expect.anything(), 'rechnung.xml'))
    expect(request).toHaveBeenCalledWith('/api/supplier-e-invoices/receipt-1/xml', { cache: 'no-store' })
  })

  it.each([
    ['DEMO', [ids.supplierEInvoiceDownloadOriginal]],
    ['TECH', []],
  ] as const)('WHEN the role is %s THEN only what it may do is offered', async (role, offered) => {
    session.role = role
    const palette = openPalette()
    await openReview({})

    await waitFor(() => expect(palette.offered()).toEqual(offered))
    expect(screen.queryByRole('button', { name: texts.actions.createDraft })).not.toBeInTheDocument()
  })
})
