import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import type { CollectiveInvoiceOverview, CollectiveInvoiceOverviewRow } from '@/api/collective-invoice'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { deSales } from '@/test/de-sales'
import deCommon from '../../../../../../locales/de/common.json'
import deErrors from '../../../../../../locales/de/errors.json'
import CollectiveInvoiceOverviewPage from './CollectiveInvoiceOverviewPage'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('OWNER') }))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { activeRole: 'OWNER', activeTenant: { id: 't-1' }, activeSiteId: 'site-1' } }),
}))
vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const C = deSales.invoices.collective
const T = C.overview
const PAGE = '/finance/collective-invoices?month=2026-11'
const OVERVIEW_URL = '/api/sales/collective-invoices/overview?legalEntityId=le-1&month=2026-11&page=1'
const SITE = { id: 'site-1', code: 'W', name: 'Wien', legalEntityId: 'le-1', legalEntityName: 'Muster Handel GmbH' }
const SITE_2 = { id: 'site-2', code: 'G', name: 'Graz', legalEntityId: 'le-2', legalEntityName: 'Muster Teile GmbH' }

const row = (number: number, overrides: Partial<CollectiveInvoiceOverviewRow> = {}): CollectiveInvoiceOverviewRow => ({
  fingerprint: `print-${number}`,
  delivery_count: 2,
  line_count: 2,
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  vat: [{ rate: '20.00', net: '100.00', tax: '20.00' }],
  blocked_customers: [],
  missing_order_number: false,
  problems: [],
  recipient: { id: `cust-${number}`, name: `Kunde ${number}` },
  site: { id: 'site-1', name: 'Wien' },
  part_number: 1,
  part_count: 1,
  returned_net: '0.00',
  month_finished: true,
  vat_may_belong_to_old_month: false,
  ...overrides,
})
const overview = (rows: CollectiveInvoiceOverviewRow[], overrides: Partial<CollectiveInvoiceOverview> = {}): CollectiveInvoiceOverview => ({
  month: '2026-11',
  page: 1,
  page_count: 1,
  group_count: rows.length,
  rows,
  ...overrides,
})
const BLOCKED = { blocked_customers: [{ id: 'cust-9', name: 'Kunde 9', block_level: 'INVOICING' as const, block_reason: 'Zahlt nicht' }] }

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response
const refusal = (code: string, status: number) => () => json({ statusCode: status, code, message: code }, status)
const lost = () => Promise.reject(new TypeError('Failed to fetch'))
const issued = (number: number) => () =>
  json({ id: `inv-${number}`, invoice_number: `RE-${number}`, date: '2026-12-31', due_date: '2027-01-14', total_gross: '120.00' }, 201)

let server: { sites: unknown[]; overview: () => Response | Promise<Response>; issue: (() => Response | Promise<Response>)[] }
let sent: { key: string | null; body: Record<string, unknown> }[]
let overviewUrls: string[]

beforeEach(() => {
  sent = []
  overviewUrls = []
  server = { sites: [SITE], overview: () => json(overview([row(1), row(2), row(3)])), issue: [] }
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const path = String(url)
    if (path === '/api/me/sites') return json(server.sites)
    if (path.endsWith('/collective-invoices')) {
      sent.push({ key: new Headers(init?.headers).get('Idempotency-Key'), body: JSON.parse(String(init?.body)) })
      return (server.issue.shift() ?? issued(sent.length))()
    }
    overviewUrls.push(path)
    return server.overview()
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function Palette() {
  return useMountedPageActions().map((item) => (
    <button key={item.id} type="button" data-testid={`palette-${item.id}`} title={item.label} onClick={() => item.onSelect?.()}>
      {item.id}
    </button>
  ))
}

function Address() {
  const { pathname, search } = useLocation()
  return <output data-testid="address">{pathname + search}</output>
}

function open(path = PAGE) {
  // The app keeps answers for five minutes; this page must not.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/finance/collective-invoices" element={<CollectiveInvoiceOverviewPage />} />
          <Route path="/sales/invoices/collective" element={<Link to={PAGE}>Zur Übersicht</Link>} />
          <Route path="/sales/invoices/:id" element={<div>Rechnungsseite</div>} />
        </Routes>
        <Palette />
        <Address />
      </MemoryRouter>
      <EntityActionConfirmHost />
    </QueryClientProvider>,
  )
}

async function show(path = PAGE) {
  const view = open(path)
  await screen.findAllByTestId('collective-overview-row')
  return view
}

const rowOf = (name: string) => screen.getByRole('link', { name }).closest('li')!
const tickOf = (name: string) => within(rowOf(name)).getByRole('checkbox')
const tickAll = () => fireEvent.click(screen.getByRole('checkbox', { name: T.selectAll }))
const issueButton = (count: number) => screen.getByRole('button', { name: T.issueSelected.replace('{{count}}', String(count)) })
const resend = async () => fireEvent.click(await screen.findByRole('button', { name: C.resend }))
const question = async () => within(await screen.findByRole('alertdialog'))
const paletteEntry = () => screen.queryByTestId('palette-invoice.collectiveIssue')
const panel = () => screen.getByTestId('collective-invoice-run')
const summary = (done: number, failed: number, waiting: number) =>
  T.summary.replace('{{issued}}', String(done)).replace('{{failed}}', String(failed)).replace('{{waiting}}', String(waiting))
const confirmIssue = async (count: number) => {
  fireEvent.click(issueButton(count))
  fireEvent.click((await question()).getByRole('button', { name: C.confirm.submit }))
}
const bodyOf = (number: number) => ({ recipientCustomerId: `cust-${number}`, siteId: 'site-1', month: '2026-11', fingerprint: `print-${number}` })

describe('CollectiveInvoiceOverviewPage (AUT-4540)', () => {
  it('loads 100 customers with one request', async () => {
    server.overview = () => json(overview(Array.from({ length: 100 }, (_, index) => row(index + 1))))
    await show()
    expect(screen.getAllByTestId('collective-overview-row')).toHaveLength(100)
    expect(overviewUrls).toEqual([OVERVIEW_URL])
    expect(sent).toEqual([])
    expect(screen.getByText(T.groups.replace('{{total}}', '100'))).toBeInTheDocument()
  })

  it('shows what each invoice holds and links to its deliveries', async () => {
    server.overview = () =>
      json(
        overview([
          row(1, { part_count: 2, returned_net: '72.00', month_finished: false, vat_may_belong_to_old_month: true }),
          row(2, { problems: [{ code: 'ACCOUNTING_MAPPING_INCOMPLETE', line_number: '2', tax_rate: '20.00' }] }),
        ]),
      )
    await show()
    const first = rowOf('Kunde 1')
    for (const text of ['Wien', 'Rechnung 1 von 2', '2 Lieferungen', 'Davon zurückgegeben, netto', '72,00', C.monthRunning, '100,00', '20,00', '120,00']) {
      expect(first).toHaveTextContent(text)
    }
    expect(screen.getByRole('link', { name: 'Kunde 1' })).toHaveAttribute(
      'href',
      '/sales/invoices/collective?customer=cust-1&site=site-1&month=2026-11&company=le-1',
    )
    expect(rowOf('Kunde 2')).not.toHaveTextContent('zurückgegeben')
    expect(rowOf('Kunde 2')).toHaveTextContent(deErrors.codes.ACCOUNTING_MAPPING_INCOMPLETE)
    expect(rowOf('Kunde 2')).toHaveTextContent('USt 20 %')
    expect(screen.getAllByText(C.oldMonth.text)).toHaveLength(1)
  })

  it('WHEN one of three rows is refused THEN the others are issued, each with its own request, and the list loads once', async () => {
    await show()
    expect(issueButton(0)).toBeDisabled()
    expect(issueButton(0)).toHaveAccessibleDescription(T.noneSelected)
    tickAll()
    server.issue = [issued(1), refusal('CUSTOMER_IDENTITY_INCOMPLETE', 422), issued(3)]
    server.overview = () => json(overview([row(2)]))
    fireEvent.click(issueButton(3))
    const confirm = await question()
    expect(confirm.getByText(/360,00/)).toBeInTheDocument()
    fireEvent.click(confirm.getByRole('button', { name: C.confirm.submit }))

    await waitFor(() => expect(panel()).toHaveTextContent(summary(2, 1, 0)))
    expect(sent.map(({ body }) => body)).toEqual([bodyOf(1), bodyOf(2), bodyOf(3)])
    expect(new Set(sent.map(({ key }) => key)).size).toBe(3)
    const links = within(panel()).getAllByRole('link')
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/sales/invoices/inv-1', '/sales/invoices/inv-3'])
    expect(panel()).toHaveTextContent(deErrors.codes.CUSTOMER_IDENTITY_INCOMPLETE)
    expect(screen.getAllByTestId('collective-overview-row')).toHaveLength(1)
    expect(overviewUrls).toHaveLength(2)
    expect(issueButton(0)).toBeDisabled()
  })

  it('WHEN a row has no clear answer THEN the run stops, and sending again repeats the same request before the rest', async () => {
    await show()
    tickAll()
    server.issue = [issued(1), lost, issued(2), issued(3)]
    await confirmIssue(3)
    await waitFor(() => expect(panel()).toHaveTextContent(summary(1, 0, 1)))
    expect(panel()).toHaveTextContent(`${summary(1, 0, 1)}, ${T.withoutAnswer.replace('{{count}}', '1')}`)
    expect(paletteEntry()).toHaveAttribute('title', C.resend)
    expect(panel()).toHaveTextContent(C.unclear)
    expect(panel()).toHaveTextContent(T.notSent)
    expect(panel()).toHaveTextContent(T.resendRest)
    expect(sent).toHaveLength(2)

    await resend()
    await waitFor(() => expect(panel()).toHaveTextContent(summary(3, 0, 0)))
    expect(panel()).not.toHaveTextContent(T.withoutAnswer.replace('{{count}} ', ''))
    expect(sent).toHaveLength(4)
    expect(sent[2]).toEqual(sent[1])
    expect(sent[3].body).toEqual(bodyOf(3))
  })

  it('WHEN a row never gets a clear answer THEN it does not hold back the others and keeps its request', async () => {
    const broken = () => json({}, 500)
    await show()
    tickAll()
    server.issue = [issued(1), broken, broken, issued(3)]
    await confirmIssue(3)
    await waitFor(() => expect(panel()).toHaveTextContent(summary(1, 0, 1)))
    await resend()
    await waitFor(() => expect(panel()).toHaveTextContent(summary(2, 0, 0)))
    expect(sent.map(({ body }) => body.fingerprint)).toEqual(['print-1', 'print-2', 'print-2', 'print-3'])

    await resend()
    await waitFor(() => expect(panel()).toHaveTextContent(summary(3, 0, 0)))
    expect(sent).toHaveLength(5)
    expect(sent[4]).toEqual(sent[1])
  })

  it('WHEN the e-invoice check is not available THEN the row fails, the run stops, and sending again issues the rest', async () => {
    const unavailable = refusal('E_INVOICE_VALIDATOR_UNAVAILABLE', 503)
    await show()
    tickAll()
    server.issue = [unavailable, lost, unavailable, issued(3)]
    await confirmIssue(3)
    await waitFor(() => expect(panel()).toHaveTextContent(summary(0, 1, 2)))
    expect(panel()).toHaveTextContent(deErrors.codes.E_INVOICE_VALIDATOR_UNAVAILABLE)
    expect(panel()).toHaveTextContent(T.resendRest)
    expect(sent.map(({ body }) => body)).toEqual([bodyOf(1)])

    await resend()
    await waitFor(() => expect(panel()).toHaveTextContent(summary(0, 1, 1)))
    expect(sent.map(({ body }) => body)).toEqual([bodyOf(1), bodyOf(2)])

    // The row was already unclear, so the same refusal neither settles it nor stops the run.
    await resend()
    await waitFor(() => expect(panel()).toHaveTextContent(summary(1, 1, 0)))
    expect(panel()).toHaveTextContent(C.unclear)
    expect(sent).toHaveLength(4)
    expect(sent[2]).toEqual(sent[1])
    expect(sent[3].body).toEqual(bodyOf(3))
  })

  it('WHEN a request without an answer waits THEN a link asks first, and staying keeps the request', async () => {
    await show()
    tickAll()
    server.issue = [issued(1), lost]
    await confirmIssue(3)
    await waitFor(() => expect(panel()).toHaveTextContent(summary(1, 0, 1)))
    fireEvent.click(screen.getByRole('link', { name: 'RE-1' }))
    const leave = await question()
    expect(leave.getByText(T.leaveText)).toBeInTheDocument()
    fireEvent.click(leave.getByRole('button', { name: T.leaveStay }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(screen.queryByText('Rechnungsseite')).toBeNull()

    await resend()
    await waitFor(() => expect(sent).toHaveLength(4))
    expect(sent[2]).toEqual(sent[1])
  })

  it('WHEN the user leaves during a run THEN the page asks, and no further row is sent', async () => {
    let answer: (response: Response) => void = () => undefined
    server.issue = [() => new Promise<Response>((resolve) => { answer = resolve })]
    await show()
    tickAll()
    await confirmIssue(3)
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(panel()).toHaveTextContent(T.progress.replace('{{done}}', '0').replace('{{total}}', '3'))
    expect(tickOf('Kunde 2')).toBeDisabled()
    expect(screen.getByLabelText(C.month)).toBeDisabled()
    fireEvent.click(screen.getByRole('link', { name: 'Kunde 2' }))
    fireEvent.click((await question()).getByRole('button', { name: T.leaveConfirm }))
    await screen.findByText('Zur Übersicht')
    await act(async () => answer(issued(1)()))
    expect(sent).toHaveLength(1)
    expect(screen.getByTestId('address')).toHaveTextContent('/sales/invoices/collective?customer=cust-2')
  })

  it('WHEN the page is gone during a run THEN no further row is sent', async () => {
    let answer: (response: Response) => void = () => undefined
    server.issue = [() => new Promise<Response>((resolve) => { answer = resolve })]
    const view = await show()
    tickAll()
    await confirmIssue(3)
    await waitFor(() => expect(sent).toHaveLength(1))
    view.unmount()
    await act(async () => answer(issued(1)()))
    expect(sent).toHaveLength(1)
  })

  it('WHEN a row has a problem or a blocked customer THEN it says why and cannot be ticked, also for the owner', async () => {
    server.overview = () => json(overview([row(1), row(2, { problems: [{ code: 'HTTP_500' }] }), row(3, BLOCKED)]))
    await show()
    expect(tickOf('Kunde 2')).toBeDisabled()
    expect(rowOf('Kunde 2')).toHaveTextContent(deErrors.codes.HTTP_500)
    expect(tickOf('Kunde 3')).toBeDisabled()
    expect(rowOf('Kunde 3')).toHaveTextContent('Zahlt nicht')
    expect(screen.getByRole('button', { name: T.blockedHint.label })).toBeInTheDocument()
    tickAll()
    await confirmIssue(1)
    await waitFor(() => expect(panel()).toHaveTextContent(summary(1, 0, 0)))
    expect(sent.map(({ body }) => body)).toEqual([bodyOf(1)])
  })

  it('WHEN a reload changes a ticked row or stops it THEN only the rows that can still be issued count', async () => {
    await show()
    tickAll()
    server.overview = () => json(overview([row(1), row(2, { fingerprint: 'print-new' }), row(3, { problems: [{ code: 'INVOICE_PAYMENT_TERMS_MISSING' }] })]))
    fireEvent.click(screen.getByRole('button', { name: T.reload }))
    await waitFor(() => expect(issueButton(1)).toBeEnabled())
    expect(overviewUrls).toHaveLength(2)
    expect(tickOf('Kunde 1')).toBeChecked()
    expect(tickOf('Kunde 2')).not.toBeChecked()
    expect(tickOf('Kunde 3')).not.toBeChecked()
    fireEvent.click(issueButton(1))
    const confirm = await question()
    expect(confirm.getByText(/120,00/)).toBeInTheDocument()
    fireEvent.click(confirm.getByRole('button', { name: C.confirm.submit }))
    await waitFor(() => expect(panel()).toHaveTextContent(summary(1, 0, 0)))
    expect(sent.map(({ body }) => body.fingerprint)).toEqual(['print-1'])
  })

  it('WHEN the user comes back to the page THEN the rows are loaded again', async () => {
    await show()
    fireEvent.click(screen.getByRole('link', { name: 'Kunde 1' }))
    fireEvent.click(await screen.findByText('Zur Übersicht'))
    await screen.findAllByTestId('collective-overview-row')
    await waitFor(() => expect(overviewUrls).toEqual([OVERVIEW_URL, OVERVIEW_URL]))
  })

  it('WHEN a run on page 2 issued a row THEN the list goes back to page 1', async () => {
    server.overview = () => json(overview([row(101)], { page: overviewUrls.at(-1)?.endsWith('page=2') ? 2 : 1, page_count: 2, group_count: 101 }))
    await show()
    fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.next }))
    expect(await screen.findByText(T.page.replace('{{page}}', '2').replace('{{pages}}', '2'))).toBeInTheDocument()
    expect(screen.getByTestId('address')).toHaveTextContent('page=2')
    tickAll()
    await confirmIssue(1)
    expect(await screen.findByText(T.page.replace('{{page}}', '1').replace('{{pages}}', '2'))).toBeInTheDocument()
    expect(screen.getByTestId('address')).not.toHaveTextContent('page=')
  })

  it('keeps company and month in the URL and starts a new month on page 1', async () => {
    server.sites = [SITE, SITE_2]
    await show(`${PAGE}&company=le-2&page=2`)
    expect(overviewUrls).toEqual(['/api/sales/collective-invoices/overview?legalEntityId=le-2&month=2026-11&page=2'])
    expect(screen.getByRole('combobox', { name: T.company })).toHaveTextContent('Muster Teile GmbH')
    fireEvent.change(screen.getByLabelText(C.month), { target: { value: '2026-12' } })
    await waitFor(() => expect(overviewUrls.at(-1)).toBe('/api/sales/collective-invoices/overview?legalEntityId=le-2&month=2026-12&page=1'))
    expect(screen.getByTestId('address')).toHaveTextContent('/finance/collective-invoices?month=2026-12&company=le-2')
  })

  it('WHEN the month field is cleared THEN it stays empty and the list stays, until a month is typed', async () => {
    await show()
    const month = screen.getByLabelText(C.month)
    fireEvent.change(month, { target: { value: '' } })
    expect(month).toHaveValue('')
    expect(screen.getByTestId('address')).toHaveTextContent('month=2026-11')
    fireEvent.change(month, { target: { value: '2026-12' } })
    expect(month).toHaveValue('2026-12')
    await waitFor(() => expect(overviewUrls.at(-1)).toContain('month=2026-12'))
    expect(overviewUrls).toHaveLength(2)
  })

  it('WHEN the link names a company without an own site THEN the company of the active site is shown', async () => {
    await show(`${PAGE}&company=le-foreign`)
    expect(overviewUrls).toEqual([OVERVIEW_URL])
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('is offered in Cmd+K only while rows are ticked, and asks the same question there', async () => {
    await show()
    expect(paletteEntry()).toBeNull()
    fireEvent.click(tickOf('Kunde 2'))
    expect(paletteEntry()).toHaveAttribute('title', C.issue)
    fireEvent.click(paletteEntry()!)
    fireEvent.click((await question()).getByRole('button', { name: C.confirm.submit }))
    await waitFor(() => expect(sent.map(({ body }) => body)).toEqual([bodyOf(2)]))
  })

  it('says that nothing is open', async () => {
    server.overview = () => json(overview([]))
    open()
    expect(await screen.findByText(T.empty)).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(paletteEntry()).toBeNull()
  })

  it('WHEN loading fails THEN the page says so and reload tries again', async () => {
    server.overview = () => json({}, 500)
    open()
    expect(screen.getByText(deCommon.shell.loading)).toBeInTheDocument()
    expect(await screen.findByRole('alert')).toHaveTextContent(T.loadFailed)
    server.overview = () => json(overview([row(1)]))
    fireEvent.click(screen.getByRole('button', { name: T.reload }))
    expect(await screen.findByText('Kunde 1')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe("CollectiveInvoiceOverviewPage customer's order number (AUT-4910)", () => {
  it('WHEN a number is missing THEN the row cannot be ticked and says to issue it on its own', async () => {
    server.overview = () => json(overview([row(1, { missing_order_number: true }), row(2)]))
    await show()
    expect(screen.getByText(T.orderNumberMissing)).toBeInTheDocument()
    const [first, second] = screen.getAllByTestId('collective-overview-row')
    expect(within(first!).getByRole('checkbox')).toBeDisabled()
    expect(within(second!).getByRole('checkbox')).not.toBeDisabled()
  })
})
