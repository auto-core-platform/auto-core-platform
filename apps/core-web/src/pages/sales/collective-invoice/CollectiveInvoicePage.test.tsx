import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import type { CollectiveInvoicePreview, CollectivePreviewPart } from '@/api/collective-invoice'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { deCommon } from '@/test/de-common'
import { deCustomers } from '@/test/de-customers'
import { deSales } from '@/test/de-sales'
import deErrors from '../../../../../../locales/de/errors.json'
import deWorkshop from '../../../../../../locales/de/workshop.json'
import CollectiveInvoicePage from './CollectiveInvoicePage'

const auth = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'OWNER' | 'ACCOUNTING' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role) }))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { activeRole: auth.role } }),
}))
vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const T = deSales.invoices.collective
const SELECTION = { recipientCustomerId: 'cust-1', siteId: 'site-1', month: '2026-12' }
const PAGE = '/sales/invoices/collective?customer=cust-1&site=site-1&month=2026-12'

const delivery = {
  id: 'd-1',
  delivery_number: 'LS-2026-000001',
  delivery_date: '2026-12-03',
  sales_order_id: 'so-1',
  order_number: 'SO-2026-1001',
  customer_order_number: null as string | null,
  ordering_customer_name: 'Muster Filiale GmbH',
  picked_up_by: 'Max Muster',
  net: '50.00',
  lines: [
    {
      id: 'dl-1', part_number: 'OF-1025', description: 'Ölfilter', quantity: '4.000', unit: 'pcs', unit_price: '13.89',
      line_discount_type: 'PERCENTAGE' as const, line_discount_value: '10', net_amount: '50.00', tax_rate: '20.00',
    },
  ],
}
const part = (overrides: Partial<CollectivePreviewPart> = {}): CollectivePreviewPart => ({
  fingerprint: 'print-1',
  delivery_count: 3,
  line_count: 3,
  total_net: '314.00',
  total_tax: '62.80',
  total_gross: '376.80',
  vat: [{ rate: '20.00', net: '314.00', tax: '62.80' }],
  blocked_customers: [],
  missing_order_number: false,
  problems: [],
  deliveries: [delivery],
  ...overrides,
})
const preview = (parts: CollectivePreviewPart[], overrides: Partial<CollectiveInvoicePreview> = {}): CollectiveInvoicePreview => ({
  recipient: { id: 'cust-1', name: 'Muster GmbH' },
  site: { id: 'site-1', name: 'Wien' },
  month: '2026-12',
  month_finished: true,
  vat_may_belong_to_old_month: false,
  parts,
  ...overrides,
})
const BLOCKED = { blocked_customers: [{ id: 'cust-1', name: 'Muster GmbH', block_level: 'INVOICING' as const, block_reason: 'Zahlt nicht' }] }

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response
const refusal = (code: string, status = 409) => () => json({ statusCode: status, code, message: code }, status)
const lost = () => Promise.reject(new TypeError('Failed to fetch'))
const issued = () => json({ id: 'inv-1', invoice_number: 'RE-2026-0042', date: '2026-12-31', due_date: '2027-01-14', total_gross: '376.80' }, 201)

let server: { preview: CollectiveInvoicePreview; issue: (() => Response | Promise<Response>)[] }
let sent: { key: string | null; body: Record<string, unknown> }[]
let previewUrls: string[]

beforeEach(() => {
  auth.role = 'ADMIN'
  sent = []
  previewUrls = []
  server = { preview: preview([part()]), issue: [] }
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const path = String(url)
    if (path.endsWith('/collective-invoices')) {
      sent.push({ key: new Headers(init?.headers).get('Idempotency-Key'), body: JSON.parse(String(init?.body)) })
      return (server.issue.shift() ?? issued)()
    }
    previewUrls.push(path)
    return json(server.preview)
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

async function show(path = PAGE) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/sales/invoices/collective" element={<CollectiveInvoicePage />} />
          <Route path="/sales/invoices/:id" element={<div>Rechnungsseite</div>} />
        </Routes>
        <Palette />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  if (path === PAGE) await screen.findByRole('heading', { level: 1, name: T.title })
}

const issueButtons = () => screen.getAllByRole('button', { name: T.issue })
const dialog = async () => within(await screen.findByRole('dialog'))
const openDialog = async (index = 0) => {
  fireEvent.click(issueButtons()[index]!)
  return dialog()
}
const paletteEntry = () => screen.queryByTestId('palette-invoice.collectiveIssue')
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

describe('CollectiveInvoicePage (AUT-4537)', () => {
  it('shows recipient, site, month, the deliveries and the amounts of the server', async () => {
    await show()
    expect(previewUrls).toEqual(['/api/sales/collective-invoices/preview?recipientCustomerId=cust-1&siteId=site-1&month=2026-12'])
    for (const text of ['Muster GmbH', 'Wien', '12/2026']) expect(screen.getByText(text)).toBeInTheDocument()
    const card = screen.getByTestId('collective-invoice-part')
    for (const text of ['3 Lieferungen', 'LS-2026-000001', '03.12.2026', 'Bestellt von Muster Filiale GmbH', 'Abgeholt von Max Muster', 'OF-1025 · Ölfilter', '10 %']) {
      expect(card).toHaveTextContent(text)
    }
    expect(within(card).getByText('SO-2026-1001')).toHaveAttribute('href', '/sales-orders/so-1')
    for (const text of ['314,00', '62,80', '376,80']) expect(screen.getByTestId('document-totals')).toHaveTextContent(text)
    expect(screen.queryByText(T.monthRunning)).toBeNull()
    expect(screen.queryByText(T.oldMonth.text)).toBeNull()
  })

  it('issues exactly the previewed part and opens the invoice', async () => {
    await show()
    const confirm = await openDialog()
    expect(confirm.getByText(/376,80/)).toBeInTheDocument()
    expect(confirm.getByText('3')).toBeInTheDocument()
    fireEvent.click(confirm.getByRole('button', { name: T.confirm.submit }))
    expect(await screen.findByText('Rechnungsseite')).toBeInTheDocument()
    expect(sent).toEqual([{ key: expect.any(String), body: { ...SELECTION, fingerprint: 'print-1' } }])
    expect(toast.success).toHaveBeenCalledWith(T.done.replace('{{number}}', 'RE-2026-0042'))
  })

  it('WHEN the month needs two invoices THEN each has its own button, and the message names the one that is left', async () => {
    server.preview = preview([part(), part({ fingerprint: 'print-2', total_gross: '12.00' })])
    await show()
    expect(screen.queryByTestId('document-totals')).toBeNull()
    const cards = screen.getAllByTestId('collective-invoice-part')
    expect(cards[0]).toHaveTextContent('Rechnung 1 von 2')
    expect(cards[1]).toHaveTextContent('Rechnung 2 von 2')
    const confirm = await openDialog(1)
    fireEvent.click(confirm.getByRole('button', { name: T.confirm.submit }))
    await screen.findByText('Rechnungsseite')
    expect(sent[0].body.fingerprint).toBe('print-2')
    expect(toast.success).toHaveBeenCalledWith(T.doneMore_one.replace('{{number}}', 'RE-2026-0042').replace('{{count}}', '1'))
  })

  it('WHEN data is missing THEN every problem is listed with its detail and the button names the first one', async () => {
    server.preview = preview([
      part({
        problems: [
          { code: 'CUSTOMER_IDENTITY_INCOMPLETE', missing_fields: ['address_street', 'address_zip', 'unknown_field'] },
          { code: 'ACCOUNTING_MAPPING_INCOMPLETE', line_number: '2', tax_rate: '20.00' },
        ],
        deliveries: [
          delivery,
          { ...delivery, id: 'd-2', delivery_number: 'LS-2026-000002', lines: [{ ...delivery.lines[0], id: 'dl-2', part_number: 'BS-7', description: 'Bremsscheibe' }] },
        ],
      }),
    ])
    await show()
    const [customer, mapping] = within(screen.getByRole('list', { name: T.problem.list })).getAllByRole('listitem')
    expect(customer).toHaveTextContent(deErrors.codes.CUSTOMER_IDENTITY_INCOMPLETE)
    expect(customer).toHaveTextContent(`Fehlt: ${deCustomers.dialog.street}, ${deCustomers.dialog.zip}`)
    expect(customer).not.toHaveTextContent('unknown')
    expect(mapping).toHaveTextContent('LS-2026-000002 · BS-7 · Bremsscheibe · USt 20 %')
    expect(issueButtons()[0]).toBeDisabled()
    expect(issueButtons()[0]).toHaveAccessibleDescription(T.reasons.customer)
    expect(paletteEntry()).toBeNull()
  })

  it('WHEN the e-invoice cannot be written THEN the fields, the line and its rate are named', async () => {
    server.preview = preview([
      part({
        problems: [
          { code: 'E_INVOICE_FACTS_INCOMPLETE', missing_fields: ['buyer.name', 'buyer.address', 'buyer.electronic_address', 'buyer_reference'] },
          { code: 'E_INVOICE_FACTS_INCOMPLETE', line_number: '1', tax_rate: '16.00' },
        ],
      }),
    ])
    await show()
    const { name, address, electronic_address: endpoint, buyer_reference: reference } = deCommon.eInvoice.fields
    const [recipient, line] = within(screen.getByRole('list', { name: T.problem.list })).getAllByRole('listitem')
    expect(recipient).toHaveTextContent(deErrors.codes.E_INVOICE_FACTS_INCOMPLETE)
    expect(recipient).toHaveTextContent(`Fehlt: ${name}, ${address}, ${endpoint}, ${reference}`)
    expect(line).toHaveTextContent('LS-2026-000001 · OF-1025 · Ölfilter · USt 16 %')
    expect(issueButtons()[0]).toBeDisabled()
    expect(issueButtons()[0]).toHaveAccessibleDescription(T.reasons.eInvoice)
  })

  it('WHEN the period is locked THEN the button says so before anything is sent', async () => {
    server.preview = preview([part({ problems: [{ code: 'FISCAL_PERIOD_LOCKED' }] })])
    await show()
    expect(screen.getByRole('list', { name: T.problem.list })).toHaveTextContent(deErrors.codes.FISCAL_PERIOD_LOCKED)
    expect(issueButtons()[0]).toBeDisabled()
    expect(issueButtons()[0]).toHaveAccessibleDescription(T.reasons.periodLocked)
  })

  it('WHEN a customer is blocked THEN only the owner can issue', async () => {
    server.preview = preview([part(BLOCKED)])
    await show()
    expect(screen.getByRole('list', { name: T.problem.list })).toHaveTextContent('Zahlt nicht')
    expect(issueButtons()[0]).toBeDisabled()
    expect(issueButtons()[0]).toHaveAccessibleDescription(T.reasons.blockedOwnerOnly)
    expect(paletteEntry()).toBeNull()
  })

  it('WHEN the owner overrides the block THEN the reason is sent', async () => {
    auth.role = 'OWNER'
    server.preview = preview([part(BLOCKED)])
    await show()
    const confirm = await openDialog()
    const submit = confirm.getByRole('button', { name: T.confirm.submit })
    expect(submit).toHaveAccessibleDescription(deSales.orders.block.overrideNeeded)
    fireEvent.click(confirm.getByRole('checkbox', { name: deCustomers.block.overrideCheckbox }))
    fireEvent.change(confirm.getByRole('textbox', { name: deCustomers.block.overrideReasonLabel }), { target: { value: ' Zahlung zugesagt ' } })
    fireEvent.click(submit)
    await screen.findByText('Rechnungsseite')
    expect(sent[0].body).toEqual({ ...SELECTION, fingerprint: 'print-1', overrideCustomerBlock: true, blockOverrideReason: 'Zahlung zugesagt' })
  })

  it('says that the VAT may belong to an old month, and that the month still runs', async () => {
    server.preview = preview([part()], { month_finished: false, vat_may_belong_to_old_month: true })
    await show()
    expect(screen.getByText(T.monthRunning)).toBeInTheDocument()
    expect(screen.getByText(T.oldMonth.text)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: T.oldMonth.hintLabel }))
    expect((await screen.findAllByText(T.oldMonth.effect)).length).toBeGreaterThan(0)
    expect(issueButtons()[0]).toBeEnabled()
  })

  it('WHEN the deliveries changed meanwhile THEN the preview is loaded again and only a new click sends it, with a new key', async () => {
    server.issue = [refusal('COLLECTIVE_PREVIEW_STALE')]
    await show()
    const confirm = await openDialog()
    server.preview = preview([part({ fingerprint: 'print-new', total_gross: '290.40' })])
    fireEvent.click(confirm.getByRole('button', { name: T.confirm.submit }))
    await closed()
    expect(toast.error).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.getByTestId('document-totals')).toHaveTextContent('290,40'))
    expect(sent).toHaveLength(1)

    fireEvent.click((await openDialog()).getByRole('button', { name: T.confirm.submit }))
    await screen.findByText('Rechnungsseite')
    expect(sent[1].body.fingerprint).toBe('print-new')
    expect(sent[1].key).not.toBe(sent[0].key)
  })

  it.each([
    ['is lost', lost],
    ['is a 502', () => json({}, 502)],
    ['is a 409 that can hide a commit', refusal('COLLECTIVE_INVOICE_CONCURRENT')],
  ])('WHEN the answer %s THEN the same request is sent again and nothing else can be issued, also when the preview is empty', async (_name, answer) => {
    server.preview = preview([part(), part({ fingerprint: 'print-2' })])
    server.issue = [answer]
    await show()
    let confirm = await openDialog()
    fireEvent.click(confirm.getByRole('button', { name: T.confirm.submit }))
    expect(await confirm.findByRole('status')).toHaveTextContent(T.unclear)
    await waitFor(() => expect(confirm.getByRole('button', { name: deSales.shared.cancel })).toBeEnabled())
    fireEvent.click(confirm.getByRole('button', { name: deSales.shared.cancel }))
    await closed()
    for (const button of issueButtons()) {
      expect(button).toBeDisabled()
      expect(button).toHaveAccessibleDescription(T.reasons.resendFirst)
    }
    expect(paletteEntry()).toHaveAttribute('title', T.resend)

    fireEvent.click(screen.getByRole('button', { name: T.resend }))
    confirm = await dialog()
    fireEvent.click(confirm.getByRole('button', { name: T.resend }))
    await screen.findByText('Rechnungsseite')
    expect(sent).toHaveLength(2)
    expect(sent[1]).toEqual(sent[0])
  })

  it('WHEN the e-invoice check is not available THEN nothing is booked and the next click has a new key', async () => {
    server.issue = [refusal('E_INVOICE_VALIDATOR_UNAVAILABLE', 503)]
    await show()
    fireEvent.click((await openDialog()).getByRole('button', { name: T.confirm.submit }))
    await closed()
    expect(toast.error).toHaveBeenCalledWith(deErrors.codes.E_INVOICE_VALIDATOR_UNAVAILABLE)
    expect(screen.queryByRole('button', { name: T.resend })).toBeNull()

    fireEvent.click((await openDialog()).getByRole('button', { name: T.confirm.submit }))
    await screen.findByText('Rechnungsseite')
    expect(sent).toHaveLength(2)
    expect(sent[1].body).toEqual(sent[0].body)
    expect(sent[1].key).not.toBe(sent[0].key)
  })

  it('WHEN the e-invoice check is not available after a lost answer THEN the request keeps its key', async () => {
    server.issue = [lost, refusal('E_INVOICE_VALIDATOR_UNAVAILABLE', 503)]
    await show()
    const confirm = await openDialog()
    fireEvent.click(confirm.getByRole('button', { name: T.confirm.submit }))
    for (const count of [1, 2]) {
      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(count))
      await waitFor(() => expect(confirm.getByRole('button', { name: T.resend })).toBeEnabled())
      fireEvent.click(confirm.getByRole('button', { name: T.resend }))
    }
    await screen.findByText('Rechnungsseite')
    expect(sent).toHaveLength(3)
    expect(sent[1]).toEqual(sent[0])
    expect(sent[2]).toEqual(sent[0])
  })

  it('WHEN the lost request issued everything THEN the empty page still offers to send it again', async () => {
    server.issue = [lost]
    await show()
    const confirm = await openDialog()
    server.preview = preview([])
    fireEvent.click(confirm.getByRole('button', { name: T.confirm.submit }))
    await confirm.findByRole('status')
    expect(await screen.findByText(T.empty)).toBeInTheDocument()
    await waitFor(() => expect(confirm.getByRole('button', { name: T.resend })).toBeEnabled())
    fireEvent.click(confirm.getByRole('button', { name: T.resend }))
    await screen.findByText('Rechnungsseite')
    expect(sent[1]).toEqual(sent[0])
  })

  it('WHEN no delivery is open THEN the page says so and leads back to the list', async () => {
    server.preview = preview([])
    await show()
    expect(screen.getByText(T.empty)).toBeInTheDocument()
    expect(screen.getByText(T.back)).toHaveAttribute('href', '/sales/invoices?view=delivered')
    expect(screen.queryByRole('button', { name: T.issue })).toBeNull()
    expect(paletteEntry()).toBeNull()
  })

  it('WHEN the page was opened from the overview THEN it leads back to the same company and month', async () => {
    server.preview = preview([])
    await show(`${PAGE}&company=le-1`)
    expect(await screen.findByText(T.backToMonth)).toHaveAttribute('href', '/finance/collective-invoices?company=le-1&month=2026-12')
    expect(screen.queryByText(T.back)).toBeNull()
  })

  it('WHEN the link names no customer THEN nothing is asked and the page is not found', async () => {
    await show('/sales/invoices/collective?month=2026-12')
    expect(screen.getByText(T.notFound)).toBeInTheDocument()
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  it('is offered in Cmd+K, opens the same dialog there, and is gone while the dialog is open', async () => {
    await show()
    expect(paletteEntry()).toHaveAttribute('title', T.issue)
    fireEvent.click(paletteEntry()!)
    expect((await dialog()).getByRole('button', { name: T.confirm.submit })).toBeEnabled()
    expect(paletteEntry()).toBeNull()
  })

  it('WHEN there are more than 50 deliveries THEN the rest shows on demand', async () => {
    const deliveries = Array.from({ length: 60 }, (_, index) => ({ ...delivery, id: `d-${index}`, delivery_number: `LS-${index}` }))
    server.preview = preview([part({ delivery_count: 60, deliveries })])
    await show()
    expect(screen.queryByText('LS-59')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: T.showMore.replace('{{count}}', '10') }))
    expect(screen.getByText('LS-59')).toBeInTheDocument()
  })
})

describe("CollectiveInvoicePage customer's order number (AUT-4910)", () => {
  const withNumber = { ...delivery, customer_order_number: 'PO-1' }
  const missing = part({ missing_order_number: true, deliveries: [withNumber, { ...delivery, id: 'd-2', delivery_number: 'LS-2026-000002' }] })

  it('WHEN a delivery has no number THEN each note shows its own and an admin issues with a reason', async () => {
    server.preview = preview([missing])
    await show()
    const number = deSales.orders.customerNumber.short.replace('{{number}}', 'PO-1')
    expect(screen.getAllByText(number)).toHaveLength(1)
    const confirm = await openDialog()
    const submit = confirm.getByRole('button', { name: T.confirm.submit })
    expect(submit).toBeDisabled()
    expect(submit).toHaveAccessibleDescription(deSales.orders.customerNumber.reasonNeeded)
    fireEvent.change(await confirm.findByLabelText(deWorkshop.payerApproval.overrideReason), { target: { value: 'Folgt' } })
    fireEvent.click(submit)
    await screen.findByText('Rechnungsseite')
    expect(sent[0].body).toEqual({ ...SELECTION, fingerprint: 'print-1', payerReferenceOverrideReason: 'Folgt' })
  })

  it('WHEN a number is missing THEN without owner or admin the button says why', async () => {
    auth.role = 'ACCOUNTING'
    server.preview = preview([missing])
    await show()
    expect(issueButtons()[0]).toBeDisabled()
    expect(issueButtons()[0]).toHaveAccessibleDescription(T.reasons.orderNumberMissing)
  })
})
