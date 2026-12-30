import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import type { SupplierEInvoiceDetail } from '@/api/supplier-e-invoices'
import { registerGermanUiForTests } from '@/test/german-ui'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import deErrors from '../../../../../../locales/de/errors.json'
import de from '../../../../../../locales/de/finance.json'
import { receipt } from './receipt.fixture'
import { SupplierEInvoiceReviewDialog } from './SupplierEInvoiceReviewDialog'

registerGermanUiForTests()

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/api/vendors', () => {
  const vendors = [
    { id: 'vendor-1', name: 'Teile Beispiel GmbH', is_active: true },
    { id: 'vendor-2', name: 'Teile Beispiel Filiale', is_active: true },
  ]
  return { useVendors: () => ({ data: { data: vendors } }), useVendor: () => ({ data: undefined }) }
})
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
  beforeEach(() => vi.clearAllMocks())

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
    await openReview({
      existingBill: {
        id: 'bill-7',
        vendorId: 'vendor-1',
        vendorName: 'Teile Beispiel GmbH',
        vendorInvoiceNumber: 'RE-4302',
        status: 'DRAFT',
        invoiceDate: '2026-12-02',
        totalAmount: '118.00',
        attachable: true,
      },
    })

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
