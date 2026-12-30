import { QueryClientProvider, onlineManager, type QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useEffect } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { createAppQueryClient } from '@/api/query-client'
import { registerPaymentKeys } from '@/api/register-payments'
import { invoiceKeys } from '@/api/sales'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import InvoiceDetailPage from './InvoiceDetailPage'

// Only `fetch` is mocked: the request function, its error and the retry rules of the app are the real ones.
let role: 'OWNER' | 'SALES' = 'OWNER'
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role) }))

const INVOICE = {
  id: 'inv-1', status: 'ISSUED', invoice_number: 'RE-2026-0001', customer_id: 'cust-1',
  customer: { id: 'cust-1', type: 'PRIVATE', first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com' },
  date: '2099-01-15T00:00:00.000Z', due_date: '2099-01-29T00:00:00.000Z',
  total_net: '100.00', total_tax: '20.00', total_gross: '120.00', items: [],
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const found = () => Promise.resolve(json(INVOICE))
const failure = (status: number, code: string) => () => Promise.resolve(json({ statusCode: status, code, message: 'English server text' }, status))
const noNetwork = () => Promise.reject(new TypeError('Failed to fetch'))

const OTHER_READS: Record<string, unknown> = {
  '/api/me/sites': [],
  '/api/invoices/inv-1/settlement': { invoiceId: 'inv-1', invoiceStatus: 'ISSUED', rksvMode: 'OFF', outstanding: '120.00', payment: null, bankPayments: [] },
  '/api/invoices/inv-1/deliveries': { deliveries: [], draft: { recipientEmail: 'ada@example.com', message: '', attachmentName: 'RE.pdf', eInvoice: false } },
  '/api/invoices/inv-1/credit-notes': { creditNotes: [], remainingLines: [], coverageStatus: 'NONE', requests: [] },
}

let answer: () => Promise<Response>
let reads = 0
/** Answers of other requests that differ from `OTHER_READS`. */
let others: Record<string, () => Promise<Response>> = {}
let palette: string[] = []
let client: QueryClient

function Palette() {
  const actions = useCurrentRecordActions({ entity: 'invoice', id: 'inv-1' })
  useEffect(() => {
    palette = actions.map(({ id }) => id)
  })
  return null
}

function open() {
  client = createAppQueryClient()
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/sales/invoices/inv-1']}>
        <Routes>
          <Route path="/sales/invoices/:id" element={<InvoiceDetailPage />} />
          <Route path="*" element={<p>other page</p>} />
        </Routes>
        <Palette />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const RETRY = { name: 'Erneut versuchen' }
const PATIENT = { timeout: 4000 } // Network and 5xx failures are tried twice, one second apart.
const expectWayBack = () => expect(screen.getByRole('link')).toHaveAttribute('href', '/sales/invoices')
const expectInvoice = () => screen.findByRole('heading', { level: 1, name: 'RE-2026-0001' }, PATIENT)

beforeEach(() => {
  reads = 0
  role = 'OWNER'
  others = {}
  palette = []
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://localhost').pathname
    if (path === '/api/sales/invoices/inv-1') {
      reads += 1
      return answer()
    }
    if (path in others) return others[path]()
    return Promise.resolve(path in OTHER_READS ? json(OTHER_READS[path]) : json({ statusCode: 404 }, 404))
  }))
})
afterEach(() => {
  cleanup()
  onlineManager.setOnline(true)
  vi.unstubAllGlobals()
})

describe('an invoice that does not load', () => {
  it('WHEN the answer is 404 THEN it is not found, with a way back and no second try', async () => {
    answer = failure(404, 'HTTP_404')
    open()
    expect(await screen.findByText('Rechnung nicht gefunden.')).toBeInTheDocument()
    expectWayBack()
    expect(screen.queryByRole('button', RETRY)).toBeNull()
    expect(reads).toBe(1)
  })

  it.each([['the answer is 500', failure(500, 'HTTP_500')], ['the network is gone', noNetwork]])(
    'WHEN %s THEN it could not be loaded, and the second try shows the invoice',
    async (_case, failing) => {
      answer = failing
      open()
      expect(await screen.findByText(/Rechnung konnte nicht geladen werden/, undefined, PATIENT)).toBeInTheDocument()
      expect(screen.queryByText('Rechnung nicht gefunden.')).toBeNull()
      expectWayBack()
      answer = found
      fireEvent.click(screen.getByRole('button', RETRY))
      expect(await expectInvoice()).toBeInTheDocument()
    },
  )

  it('WHEN the browser is offline THEN it says so instead of loading forever, and loads once the network is back', async () => {
    answer = found
    onlineManager.setOnline(false)
    open()
    expect(await screen.findByText('Rechnung konnte nicht geladen werden.')).toBeInTheDocument()
    expect(screen.getByRole('button', RETRY)).toBeEnabled()
    expectWayBack()
    act(() => onlineManager.setOnline(true))
    expect(await expectInvoice()).toBeInTheDocument()
  })

  it('WHEN the answer is 403 THEN the reason of the API shows', async () => {
    answer = failure(403, 'HTTP_403')
    open()
    expect(await screen.findByText('Sie haben keine Berechtigung für diese Aktion.')).toBeInTheDocument()
    expect(screen.queryByText('Rechnung nicht gefunden.')).toBeNull()
    expect(screen.queryByText(/English server text/)).toBeNull()
    expectWayBack()
  })

  it.each([['500', failure(500, 'HTTP_500')], ['404', failure(404, 'HTTP_404')], ['no network', noNetwork]])(
    'WHEN a refresh in the background fails (%s) THEN the open invoice stays',
    async (_case, failing) => {
      answer = found
      open()
      await expectInvoice()
      answer = failing
      await act(() => client.refetchQueries({ queryKey: invoiceKeys.detail('inv-1') }))
      expect(client.getQueryState(invoiceKeys.detail('inv-1'))?.status).toBe('error')
      expect(screen.getByRole('heading', { level: 1, name: 'RE-2026-0001' })).toBeInTheDocument()
      expect(screen.queryByText(/Rechnung (nicht gefunden|konnte nicht)/)).toBeNull()
    },
  )
})

const SETTLEMENT = '/api/invoices/inv-1/settlement'

describe('an invoice whose payments do not load', () => {
  it('WHEN they fail THEN it says so and offers no payment, and the second try brings both back', async () => {
    answer = found
    others = { [SETTLEMENT]: failure(500, 'HTTP_500') }
    open()
    expect(await screen.findByText('Zahlungen konnten nicht geladen werden.', undefined, PATIENT)).toBeInTheDocument()
    await waitFor(() => expect(palette).toContain('invoice.send'))
    expect(palette).not.toContain('invoice.recordTransfer')
    expect(screen.queryByLabelText('Betrag (EUR)')).toBeNull()
    others = {}
    fireEvent.click(within(screen.getByTestId('document-notices')).getByRole('button', { name: 'Erneut laden' }))
    await waitFor(() => expect(palette).toContain('invoice.recordTransfer'))
    expect(screen.queryByText('Zahlungen konnten nicht geladen werden.')).toBeNull()
  })

  it('WHEN the register still loads for a member who only takes money THEN no other step is the main button yet', async () => {
    role = 'SALES'
    answer = () => Promise.resolve(json({ ...INVOICE, site_id: 'site-1', payment_terms: { days: 0 }, outstanding_amount: '120.00' }))
    let arrive: (response: Response) => void = () => {}
    others = { '/api/sites/site-1/register-payments': () => new Promise((resolve) => { arrive = resolve }) }
    open()
    await expectInvoice()
    await waitFor(() => expect(palette).toContain('invoice.send'))
    expect(screen.queryByTestId('page-main-action')).toBeNull()
    act(() => arrive(json({ data: [], usesRegister: true, outstanding: '120.00', siteTimezone: 'Europe/Vienna' })))
    await waitFor(() => expect(screen.getByTestId('page-main-action').querySelector('[data-action-id]')).toHaveAttribute('data-action-id', 'invoice.takeRegisterPayment'))
  })

  const REGISTER_LIST = '/api/sites/site-1/register-payments'
  const atRegister = () => {
    answer = () => Promise.resolve(json({ ...INVOICE, site_id: 'site-1', payment_terms: { days: 0 }, outstanding_amount: '120.00' }))
    return () => Promise.resolve(json({ ...(OTHER_READS[SETTLEMENT] as object), rksvMode: 'REQUIRED_ACP_TSE', usesCashRegister: true, siteTimezone: 'Europe/Vienna' }))
  }
  const expectBothPayments = () => {
    expect(screen.getByTestId('page-main-action').querySelector('[data-action-id]')).toHaveAttribute('data-action-id', 'invoice.takeRegisterPayment')
    expect(palette).toEqual(expect.arrayContaining(['invoice.takeRegisterPayment', 'invoice.recordTransfer']))
    expect(screen.queryByText('Zahlungen konnten nicht geladen werden.')).toBeNull()
  }
  const registerList = () => client.getQueryState(registerPaymentKeys.list('site-1', 'inv-1'))

  it('WHEN only the list of register receipts fails, at first or later, THEN a member who reads the settlement can still take the payment', async () => {
    others = { [SETTLEMENT]: atRegister(), [REGISTER_LIST]: failure(500, 'HTTP_500') }
    open()
    await expectInvoice()
    await waitFor(() => expect(registerList()?.status).toBe('error'), PATIENT)
    expectBothPayments()

    others[REGISTER_LIST] = () => Promise.resolve(json({ data: [], usesRegister: true, outstanding: '120.00', siteTimezone: 'Europe/Vienna' }))
    await act(() => client.refetchQueries({ queryKey: registerPaymentKeys.list('site-1', 'inv-1') }))
    expect(registerList()?.status).toBe('success')
    others[REGISTER_LIST] = failure(500, 'HTTP_500')
    await act(() => client.refetchQueries({ queryKey: registerPaymentKeys.list('site-1', 'inv-1') }))
    expect(registerList()?.status).toBe('error')
    expectBothPayments()
  })

  it('WHEN the list of register receipts still loads THEN the main button stays for a member who reads the settlement', async () => {
    others = { [SETTLEMENT]: atRegister(), [REGISTER_LIST]: () => new Promise(() => {}) }
    open()
    await expectInvoice()
    await waitFor(() => expect(registerList()?.fetchStatus).toBe('fetching'))
    await waitFor(() => expectBothPayments())
  })
})

it.each([[true, 'stands in the side panel'], [false, 'is absent']])('WHEN has_e_invoice is %s THEN the e-invoice card %s', async (has) => {
  answer = () => Promise.resolve(json({ ...INVOICE, has_e_invoice: has }))
  others = { '/api/invoices/inv-1/e-invoice': () => Promise.resolve(json({ structured: true, publication: 'READY', kinds: ['xml'], deliveries: [] })) }
  open()
  await expectInvoice()
  if (has) expect((await screen.findByTestId('e-invoice-document')).closest('aside')).not.toBeNull()
  else expect(screen.queryByTestId('e-invoice-document')).toBeNull()
})

describe('the steps with the keyboard', () => {
  it('WHEN Ctrl+Enter is pressed THEN the main step runs', async () => {
    answer = found
    open()
    await expectInvoice()
    const main = () => screen.getByTestId('page-main-action').querySelector('[data-action-id]')
    await waitFor(() => expect(main()).toHaveAttribute('data-action-id', 'invoice.send'))
    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true })
    expect(await screen.findByRole('dialog')).toHaveTextContent('Rechnung RE-2026-0001 senden')
  })

  it('WHEN Ctrl+K is opened THEN it holds the steps of the page', async () => {
    answer = found
    open()
    await expectInvoice()
    await waitFor(() => expect(palette).toContain('invoice.recordTransfer'))
    await screen.findByTestId('invoice-payment-card')
    const onPage = new Set<string>()
    const collect = () => document.querySelectorAll('[data-action-id^="invoice."]').forEach((node) => onPage.add(node.getAttribute('data-action-id')!))
    collect()
    for (const trigger of screen.getByTestId('record-page-header').querySelectorAll<HTMLElement>('button[aria-haspopup="menu"]')) {
      fireEvent.keyDown(trigger, { key: 'ArrowDown' })
      const menu = await screen.findByRole('menu')
      collect()
      fireEvent.keyDown(menu, { key: 'Escape' })
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    }
    expect([...onPage].sort()).toEqual([...new Set(palette)].sort())
  })
})
