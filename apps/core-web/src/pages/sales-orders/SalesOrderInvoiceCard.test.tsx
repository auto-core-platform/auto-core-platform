import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { deSales } from '@/test/de-sales'
import { SalesOrderInvoiceCard } from './SalesOrderInvoiceCard'

const auth = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'ACCOUNTING' | 'SALES' | 'DEMO' | 'TECH' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role) }))
const api = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('@/api/client', () => ({ fetchWithAuth: api.fetch }))

const card = deSales.orders.detail
const INVOICE_URL = '/api/sales/invoices/inv-1'
const CREDIT_URL = '/api/invoices/inv-1/credit-notes'

const invoiceBody = (overrides: Record<string, unknown> = {}) => ({
  id: 'inv-1',
  status: 'FINALIZED',
  invoice_number: 'RE-2026-0085',
  total_gross: '232.80',
  paid_amount: '0.00',
  outstanding_amount: '232.80',
  credited_amount: '0.00',
  ...overrides,
})

const creditNote = {
  id: 'cn-1',
  creditNumber: 'GS-2026-0007',
  status: 'FINALIZED',
  date: '2026-01-15',
  reason: 'Teil zurück',
  totalGross: '232.80',
}

const context = (coverageStatus = 'NONE', creditNotes: unknown[] = []) => ({
  coverageStatus,
  creditNotes,
  remainingLines: [],
  requests: [],
})

function serve(invoice: unknown, credit: unknown) {
  api.fetch.mockImplementation(async (url: string) => {
    const body = url === INVOICE_URL ? invoice : credit
    return body instanceof Response ? body.clone() : Response.json(body)
  })
}

const requested = () => api.fetch.mock.calls.map(([url]) => url as string).sort()

function Location() {
  const location = useLocation()
  return <output data-testid="location">{location.pathname + location.search}</output>
}

function renderCard(status = 'FINALIZED') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/sales-orders/so-1']}>
        <Routes>
          <Route
            path="*"
            element={
              <>
                <SalesOrderInvoiceCard
                  orderId="so-1"
                  invoice={{ id: 'inv-1', invoice_number: 'RE-2026-0085', draft_number: undefined, status: status as 'FINALIZED' }}
                />
                <Location />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const returnButton = () => screen.queryByRole('button', { name: card.return })
const openAmount = () => screen.queryByText(/Offener Betrag:/)
const paletteActions = () =>
  renderHook(() => useCurrentRecordActions({ entity: 'sales_order', id: 'so-1' })).result.current.map((a) => a.id)

describe('SalesOrderInvoiceCard (AUT-3380)', () => {
  beforeEach(() => {
    auth.role = 'ADMIN'
    api.fetch.mockReset()
  })
  afterEach(cleanup)

  it('WHEN the invoice is unpaid THEN it reads "Offen" with the open amount, not "Abgeschlossen"', async () => {
    serve(invoiceBody(), context())
    renderCard()

    expect(await screen.findByText(deSales.invoices.paymentState.open)).toBeInTheDocument()
    expect(openAmount()).toHaveTextContent(/232,80/)
    expect(screen.queryByText('Abgeschlossen')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: deSales.invoices.detail.relatedCreditNotes })).not.toBeInTheDocument()
  })

  it('WHEN the invoice is partly paid THEN it reads "Teilweise bezahlt" with the rest', async () => {
    serve(invoiceBody({ paid_amount: '100.00', outstanding_amount: '132.80' }), context())
    renderCard()

    expect(await screen.findByText(deSales.invoices.paymentState.partiallyPaid)).toBeInTheDocument()
    expect(openAmount()).toHaveTextContent(/132,80/)
  })

  it('WHEN the invoice is paid THEN it reads "Bezahlt" without an open amount', async () => {
    serve(invoiceBody({ paid_amount: '232.80', outstanding_amount: '0.00' }), context())
    renderCard()

    expect(await screen.findByText('Bezahlt')).toBeInTheDocument()
    expect(openAmount()).not.toBeInTheDocument()
  })

  it('WHEN the invoice is fully credited THEN it reads "Gutgeschrieben", links the note and offers no return', async () => {
    serve(
      invoiceBody({ outstanding_amount: '0.00', credited_amount: '232.80' }),
      context('FULLY_CREDITED', [creditNote]),
    )
    renderCard()

    expect(await screen.findByText(deSales.invoices.paymentState.credited)).toBeInTheDocument()
    const link = await screen.findByRole('link', { name: 'GS-2026-0007' })
    expect(link).toHaveAttribute('href', '/finance/credit-notes/cn-1')
    expect(within(screen.getByTestId('sales-order-invoice-card')).getByText(/232,80/)).toBeInTheDocument()
    expect(screen.getByText(deSales.invoices.detail.creditFully)).toBeInTheDocument()
    expect(returnButton()).not.toBeInTheDocument()
    expect(screen.queryByText(card.returnGuidance)).not.toBeInTheDocument()
  })

  it.each(['ADMIN', 'ACCOUNTING'] as const)(
    'WHEN %s presses "Rückgabe" THEN the credit-note dialog of the invoice opens',
    async (role) => {
      auth.role = role
      serve(invoiceBody(), context())
      renderCard()

      fireEvent.click(await screen.findByRole('button', { name: card.return }))

      expect(screen.getByTestId('location')).toHaveTextContent('/sales/invoices/inv-1?action=invoice.createCreditNote')
      expect(screen.queryByText(card.returnGuidance)).not.toBeInTheDocument()
    },
  )

  it('WHEN the member may issue credit notes THEN Cmd+K offers the return on the order', async () => {
    serve(invoiceBody(), context())
    renderCard()
    await screen.findByRole('button', { name: card.return })

    expect(paletteActions()).toContain('salesOrder.return')
  })

  it('WHEN SALES opens the order THEN it says who may take a return, with no button and no Cmd+K entry', async () => {
    auth.role = 'SALES'
    serve(invoiceBody(), context())
    renderCard()

    expect(await screen.findByText(card.returnGuidance)).toBeInTheDocument()
    await screen.findByText(deSales.invoices.paymentState.open)
    expect(returnButton()).not.toBeInTheDocument()
    expect(paletteActions()).not.toContain('salesOrder.return')
  })

  it('WHEN the role may not read credit notes THEN only the invoice is requested', async () => {
    auth.role = 'DEMO'
    serve(invoiceBody(), context())
    renderCard()

    await screen.findByText(deSales.invoices.paymentState.open)
    expect(requested()).toEqual([INVOICE_URL])
  })

  it('WHEN the role has no finance right THEN nothing is requested', async () => {
    auth.role = 'TECH'
    renderCard()

    await waitFor(() => expect(screen.getByText('RE-2026-0085')).toBeInTheDocument())
    expect(requested()).toEqual([])
    expect(returnButton()).not.toBeInTheDocument()
  })

  it('WHEN the invoice is a draft THEN nothing is requested and no return is offered', () => {
    renderCard('DRAFT')

    expect(requested()).toEqual([])
    expect(returnButton()).not.toBeInTheDocument()
    expect(screen.queryByText(card.returnGuidance)).not.toBeInTheDocument()
  })

  it('WHEN loading fails THEN it says so and "Neu laden" shows the state', async () => {
    serve(new Response('{}', { status: 500 }), new Response('{}', { status: 500 }))
    renderCard()

    expect(await screen.findByRole('alert')).toHaveTextContent(card.invoiceStateFailed)
    expect(returnButton()).not.toBeInTheDocument()

    serve(invoiceBody(), context())
    fireEvent.click(screen.getByRole('button', { name: card.invoiceStateReload }))

    expect(await screen.findByText(deSales.invoices.paymentState.open)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(requested()).toContain(CREDIT_URL)
  })
})
