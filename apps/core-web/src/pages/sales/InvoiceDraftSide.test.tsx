import { screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import type { Customer, Invoice } from '@/api/types'
import { RecordPage } from '@/components/page/RecordPage'
import { deCommon } from '@/test/de-common'
import { deSales } from '@/test/de-sales'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { InvoiceDraftContext, type InvoiceDraftState } from './invoice-draft-context'
import { InvoiceDraftCustomerNote, InvoiceDraftSide } from './InvoiceDraftSide'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

const copy = deSales.invoices.draft
const company = { id: 'cust-1', type: 'COMPANY', company_name: 'Muster GmbH' } as Customer
const TAX_CASE = {
  taxCase: 'DOMESTIC', suggestion: 'DOMESTIC', options: [{ taxCase: 'DOMESTIC', missing: [] }, { taxCase: 'EXPORT', missing: [] }], sellerVatId: null, customerVatId: null,
  viesResult: null, viesCheckedOn: null, viesMissingConfirmed: false, proofPresent: false, draftUpdatedAt: null,
}
const E_INVOICE = {
  relevant: true, customer_type: null, overrides: {},
  defaults: { e_invoice_profile: null, electronic_address: null, buyer_reference: null },
}
const DOWN_PAYMENT = { id: 'dp-1', invoiceId: 'inv-9', number: 'AZ-1', status: 'PAID', gross: '120.00', net: '100.00', tax: '20.00', deductedOnNumber: null }

let paths: string[] = []
let taxCase: 'DOMESTIC' | 'EXPORT'

const TOTALS = { subtotal: 10_800, discountTotal: 0, net: 10_800, taxTotal: 0, taxes: [], total: 10_800 }

function show({ invoice, customer = company, readOnly = false, totals = TOTALS }: { invoice?: Partial<Invoice>; customer?: Customer; readOnly?: boolean; totals?: typeof TOTALS } = {}) {
  const draft = {
    invoice: { id: 'inv-1', status: 'DRAFT', sales_order_id: 'so-1', customer_id: customer.id, customer, recipient_uid_threshold_gross: '10000.00', ...invoice },
    editor: { customer, totals, items: [] }, autosave: { coverUnsaved: vi.fn() }, readOnly, buildPayload: () => null, draftNotesRef: { current: undefined },
  } as unknown as InvoiceDraftState
  return renderWithQueryClient(
    <MemoryRouter>
      <InvoiceDraftContext value={draft}>
        <RecordPage back={{ to: '/', label: 'Zurück' }} title="RE-D-14" side={<InvoiceDraftSide />}><InvoiceDraftCustomerNote /></RecordPage>
      </InvoiceDraftContext>
    </MemoryRouter>,
  )
}

const panel = () => screen.getByTestId('document-side-panel')
const asked = (part: string) => paths.some((path) => path.includes(part))

beforeEach(() => {
  paths = []
  taxCase = 'DOMESTIC'
  vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
    const path = String(url)
    paths.push(path)
    const body = path.includes('/tax-case') ? { ...TAX_CASE, taxCase } : path.includes('/e-invoice') ? E_INVOICE : path.includes('/down-payments') ? { items: [DOWN_PAYMENT] } : []
    return new Response(JSON.stringify(body), { status: 200 })
  })
})

describe('InvoiceDraftSide', () => {
  it('WHEN everything has something to say THEN the missing UID stands first, the internal note last', async () => {
    show()
    await screen.findByTestId('tax-case-card')
    await screen.findByTestId('invoice-e-invoice')
    await screen.findByText('AZ-1')
    const text = panel().textContent!
    const places = [copy.recipientUidHint, 'AZ-1', deSales.taxCase.title, deCommon.eInvoice.title, copy.internalNotes].map((part) => text.indexOf(part))
    expect(places[0]).toBe(0)
    expect(places).toEqual([...places].sort((a, b) => a - b))
  })

  it.each([
    ['the draft came from an order', {}, true],
    ['the invoice is free (AUT-3333)', { sales_order: { order_number: 'FREE-1', invoice_only: true } as Invoice['sales_order'] }, false],
  ])('WHEN %s THEN its down payments are asked for: %#', async (_case, invoice, shows) => {
    show({ invoice })
    await screen.findByTestId('tax-case-card')
    expect(asked('down-payments')).toBe(shows)
    if (shows) expect(await screen.findByText('AZ-1')).toBeInTheDocument()
  })

  it('WHEN the customer is private and at home THEN neither a UID nor a tax case is asked for', async () => {
    show({ customer: { id: 'cust-1', type: 'PRIVATE', address_country: 'AT' } as Customer })
    await screen.findByTestId('invoice-e-invoice')
    expect(screen.queryByTestId('invoice-draft-uid-hint')).not.toBeInTheDocument()
    expect(asked('tax-case')).toBe(false)
  })

  it('WHEN a tax-free draft is below the limit after its discount THEN no UID is asked for', async () => {
    taxCase = 'EXPORT'
    show({ totals: { subtotal: 10_800, discountTotal: 1_080, net: 9_720, taxTotal: 1_944, taxes: [], total: 11_664 } })
    await waitFor(() => expect(screen.getByRole('combobox', { name: deSales.taxCase.title })).toHaveValue('EXPORT'))
    expect(screen.queryByTestId('invoice-draft-uid-hint')).not.toBeInTheDocument()
  })

  it('WHEN the draft is read-only THEN nothing in the panel and no note can be changed', async () => {
    const { container } = show({ readOnly: true })
    expect(await screen.findByRole('combobox', { name: deSales.taxCase.title })).toBeDisabled()
    await screen.findByTestId('invoice-e-invoice')
    await waitFor(() => expect(container.querySelectorAll('input, select, textarea').length).toBeGreaterThan(1))
    for (const field of container.querySelectorAll('input, select, textarea')) expect(field).toBeDisabled()
    expect(screen.queryByText(copy.internalNotesEmpty)).not.toBeInTheDocument()
    expect(screen.queryByText(copy.customerNoteEmpty)).not.toBeInTheDocument()
  })
})
