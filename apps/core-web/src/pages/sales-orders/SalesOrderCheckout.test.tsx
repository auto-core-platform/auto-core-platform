import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import type { SalesOrder } from '@/api/types'
import { RecordPage } from '@/components/page/RecordPage'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import deCommon from '../../../../../locales/de/common.json'
import deErrors from '../../../../../locales/de/errors.json'
import deFinance from '../../../../../locales/de/finance.json'
import { deSales } from '@/test/de-sales'
import deWorkshop from '../../../../../locales/de/workshop.json'
import { withCheckout, type SalesOrderMainActionKind } from './sales-order-main-action'
import { summarizeTax } from './sales-order-tax'
import { SalesOrderCheckoutDialog } from './SalesOrderCheckoutDialog'
import { SalesOrderLiveTotals, useSalesOrderMainAction } from './SalesOrderTotalsBar'
import { useSalesOrderSteps } from './use-sales-order-steps'
import { useSalesOrderCheckout } from './use-sales-order-checkout'
import { useSalesOrderHandOver } from './useSalesOrderHandOver'

const auth = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'SALES' | 'ACCOUNTING', session: 'ADMIN' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role) }))
vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { activeRole: auth.session } }),
}))
vi.mock('@/lib/open-document', () => ({
  openDocumentInNewTab: vi.fn(async (load: () => Promise<Blob>) => void (await load())),
}))

const text = deFinance.checkout
const action = deSales.orders.detail.checkout.action

const baseOrder = {
  id: 'so-1',
  order_number: 'SO-2026-0001',
  status: 'CONFIRMED',
  site_id: 'site-1',
  updatedAt: '2026-09-21T00:00:00.000Z',
  customer: { id: 'walk-in', type: 'PRIVATE', first_name: 'Barverkauf', last_name: '', block_level: 'NONE', is_walk_in: true },
  items: [{ id: 'a', catalog_item_id: 'filter', description: 'Ölfilter', quantity: '2', unit_price: '18.00', total: '36.00', tax_rate: 20 }],
  invoice: null,
}

const baseSummary = {
  recipientName: 'Barverkauf',
  recipientEmail: null,
  gross: '43.20',
  downPayments: '0.00',
  amountToPay: '43.20',
  paymentWay: 'EXTERNAL_KASSE' as string | null,
  registers: [] as object[],
  blocker: null as string | null,
  orderNumberMissing: false,
  invoice: null as null | { id: string; number: string; status: string },
}

const registerPayment = {
  id: 'mov-1', number: 7, registerName: 'Theke', state: 'SIGNED', createdAt: '2026-09-21T10:00:00.000Z', invoices: [],
  total: '43.20', cash: '43.20', card: '0.00', change: null, qrCodeData: null, testEnvironment: false, country: 'DE',
  signatureFailed: false, zeroReceipt: false, isCorrection: false, corrected: false, receiptOffered: false, printed: false,
}

type Server = {
  summary: typeof baseSummary
  stock: number
  invoice: { status: string; invoice_number: string | null; outstanding_amount: string } | null
  /** Settlement or pay calls that fail before one succeeds. */
  failures: number
  /** The answer of the one step the API refuses. */
  refusal?: { step: 'create-invoice' | 'finalize' | 'settlement'; status: number; body: object }
}
let server: Server
let calls: { method: string; url: string; body: Record<string, unknown> | undefined }[]

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const callsTo = (part: string, method = 'POST') => calls.filter((call) => call.method === method && call.url.includes(part))

function issue() {
  server.invoice = { status: 'FINALIZED', invoice_number: 'RE-1', outstanding_amount: server.summary.amountToPay }
}

function answer(url: string, method: string): Response {
  const { refusal } = server
  if (refusal && url.endsWith(`/${refusal.step}`)) return json(refusal.body, refusal.status)
  if (url.endsWith('/checkout')) return json(server.summary)
  if (url.includes('stock-at-site')) return json([{ catalog_item_id: 'filter', quantity_available: server.stock }])
  if (url.endsWith('/create-invoice')) {
    server.invoice = { status: 'DRAFT', invoice_number: null, outstanding_amount: server.summary.amountToPay }
    return json({ id: 'inv-1' }, 201)
  }
  if (url.endsWith('/finalize')) {
    issue()
    return json({ id: 'inv-1', status: 'FINALIZED' })
  }
  if (url.endsWith('/sales/invoices/inv-1')) return json({ id: 'inv-1', total_gross: '43.20', ...server.invoice })
  if (method === 'POST' && (url.endsWith('/settlement') || url.endsWith('/pay'))) {
    if (server.failures > 0) {
      server.failures -= 1
      return json({ message: 'Kasse nicht erreichbar' }, 500)
    }
    server.invoice = { ...server.invoice!, status: 'PAID', outstanding_amount: '0.00' }
    return url.endsWith('/pay') ? json(registerPayment) : json({ payment: { status: 'SETTLED_EXTERNAL' } }, 201)
  }
  if (url.includes('down-payments')) return json([])
  if (url.includes('/registers/')) return json({ id: 'mov-1', number: 7, tseAvailable: true })
  return json({})
}

beforeEach(() => {
  auth.role = 'ADMIN'
  auth.session = 'ADMIN'
  calls = []
  server = { summary: structuredClone(baseSummary), stock: 5, invoice: null, failures: 0 }
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const method = init?.method ?? 'GET'
    calls.push({ method, url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined })
    return answer(String(url), method)
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function Palette() {
  const actions = useCurrentRecordActions({ entity: 'sales_order', id: 'so-1' })
  return (
    <ul aria-label="palette">
      {actions.map((item) => (
        <li key={item.id}>
          <button type="button" data-testid={`palette-${item.id}`} onClick={() => item.onSelect?.()}>
            {item.id}
          </button>
        </li>
      ))}
    </ul>
  )
}

/** Frame and dialog as the page puts them together; without "Kassieren" the next step is `step`. */
function Page({ order, step }: { order: SalesOrder; step: SalesOrderMainActionKind }) {
  const checkout = useSalesOrderCheckout(order, false)
  const handOver = useSalesOrderHandOver(order, false)
  const next = withCheckout({ main: step, beside: null, reason: null }, checkout)
  const invoicing = { onCreateInvoice: vi.fn(), onCreatePartialInvoice: vi.fn(), pending: false }
  const { actions } = useSalesOrderSteps(order, { next, checkout, handOver, editorBlocked: false, busy: false, advancing: false, ...invoicing })
  const mainAction = useSalesOrderMainAction(order, {
    next, checkout, handOver, ...invoicing, supply: { kind: 'available' }, preparedOrderId: null,
    openDownPaymentId: null, confirming: false, linesBlock: null, onOrderParts: vi.fn(), onConfirmAndOrder: vi.fn(),
  })
  return (
    <>
      <RecordPage back={{ to: '/sales-orders', label: 'back' }} title="SO" statusLabel="Status" actions={actions} mainAction={mainAction} totals="live">
        <SalesOrderLiveTotals order={order} totals={{ summary: summarizeTax([{ net: 36, rate: 20 }]), subtotal: 36, discount: 0 }} outstanding="none" />
      </RecordPage>
      <SalesOrderCheckoutDialog order={order} checkout={checkout} />
    </>
  )
}

function renderPage(order: object = baseOrder, step: SalesOrderMainActionKind = 'createInvoice') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Page order={order as SalesOrder} step={step} />
        <Palette />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return client
}

const checkoutButton = () => screen.findByRole('button', { name: action })
const invoiceButton = () => screen.getByRole('button', { name: deSales.orders.detail.createInvoice })

async function openDialog() {
  fireEvent.click(await checkoutButton())
  return screen.findByRole('dialog')
}

function fillReceipt(dialog: HTMLElement) {
  fireEvent.change(within(dialog).getByLabelText(deFinance.settlement.externalReceiptNo), { target: { value: 'K-100' } })
}

const confirm = (dialog: HTMLElement) =>
  fireEvent.click(within(dialog).getByRole('button', { name: deFinance.register.take }))

describe('Kassieren on the sales order (AUT-4731)', () => {
  it('is the main action for the walk-in customer and stands beside "Rechnung erstellen" for others', async () => {
    renderPage()
    expect((await checkoutButton()).className).toContain('bg-primary')
    // The invoice alone is still possible, from the menu.
    expect(screen.queryByRole('button', { name: deSales.orders.detail.createInvoice })).toBeNull()
    fireEvent.keyDown(screen.getByRole('button', { name: deSales.orders.detail.moreActions }), { key: 'Enter' })
    expect(await screen.findByRole('menuitem', { name: deSales.orders.detail.createInvoice })).toBeTruthy()
    cleanup()

    renderPage({ ...baseOrder, customer: { ...baseOrder.customer, is_walk_in: false } })
    expect((await checkoutButton()).className).not.toContain('bg-primary')
    expect(invoiceButton().className).toContain('bg-primary')
  })

  it('invoices and takes the payment with one confirmation, in order and once', async () => {
    renderPage()
    const dialog = await openDialog()
    expect(within(dialog).getByText('Barverkauf')).toBeTruthy()
    expect(within(dialog).getByTestId('checkout-amount').textContent).toContain('43,20')
    fillReceipt(dialog)
    confirm(dialog)

    expect(await within(dialog).findByText(text.paid.replace('{{number}}', 'RE-1'))).toBeTruthy()
    const written = calls.filter((call) => call.method !== 'GET').map((call) => call.url.split('/').pop())
    expect(written).toEqual(['create-invoice', 'finalize', 'settlement'])
    expect(callsTo('/settlement')[0]!.body).toMatchObject({ method: 'CASH', amount: '43.20', externalReceiptNumber: 'K-100' })
    expect(within(dialog).getByRole('link', { name: text.openInvoice }).getAttribute('href')).toBe('/sales/invoices/inv-1')
  })

  it("AUT-4910: WHEN the order number is missing THEN an admin confirms only with a reason, which goes with the invoice", async () => {
    server.summary = { ...server.summary, orderNumberMissing: true }
    renderPage()
    const dialog = await openDialog()
    fillReceipt(dialog)
    const button = within(dialog).getByRole('button', { name: deFinance.register.take })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription(deSales.orders.customerNumber.reasonNeeded)
    fireEvent.change(await within(dialog).findByLabelText(deWorkshop.payerApproval.overrideReason), { target: { value: 'Folgt per Mail' } })
    confirm(dialog)
    await waitFor(() => expect(callsTo('/finalize', 'PUT')).toHaveLength(1))
    expect(callsTo('/finalize', 'PUT')[0]!.body).toEqual({ payerReferenceOverrideReason: 'Folgt per Mail' })
  })

  it("AUT-4910: WHEN the order number is missing THEN without owner or admin it cannot be confirmed", async () => {
    // May take payments, but is neither owner nor admin.
    auth.session = 'SALES'
    server.summary = { ...server.summary, orderNumberMissing: true }
    renderPage()
    const dialog = await openDialog()
    fillReceipt(dialog)
    expect(await within(dialog).findByText(deWorkshop.payerApproval.ownerAdminOnly)).toBeTruthy()
    const button = within(dialog).getByRole('button', { name: deFinance.register.take })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription(deSales.orders.customerNumber.missing)
  })

  it('shows the deducted down payment and takes only the rest', async () => {
    server.summary = { ...server.summary, gross: '43.20', downPayments: '10.00', amountToPay: '33.20' }
    renderPage()
    const dialog = await openDialog()
    expect(within(dialog).getByText(text.downPayments)).toBeTruthy()
    expect(within(dialog).getByText(/−.*10,00/)).toBeTruthy()
    expect(within(dialog).getByTestId('checkout-amount').textContent).toContain('33,20')
    fillReceipt(dialog)
    confirm(dialog)
    await within(dialog).findByText(text.paid.replace('{{number}}', 'RE-1'))
    expect(callsTo('/settlement')[0]!.body).toMatchObject({ amount: '33.20' })
  })

  it('says the invoice is issued when the payment fails and continues without a second invoice', async () => {
    server.failures = 1
    renderPage()
    const dialog = await openDialog()
    fillReceipt(dialog)
    confirm(dialog)

    expect(await within(dialog).findByText(text.issuedOpen.replace('{{number}}', 'RE-1'))).toBeTruthy()
    expect(within(dialog).getByRole('alert')).toBeTruthy()
    confirm(dialog)

    expect(await within(dialog).findByText(text.paid.replace('{{number}}', 'RE-1'))).toBeTruthy()
    expect(callsTo('/create-invoice')).toHaveLength(1)
    expect(callsTo('/finalize', 'PUT')).toHaveLength(1)
    const [first, second] = callsTo('/settlement')
    expect(second!.body!.idempotencyKey).toBe(first!.body!.idempotencyKey)
  })

  it.each([
    {
      step: 'create-invoice' as const,
      status: 409,
      body: { code: 'WALK_IN_LIMIT_EXCEEDED', params: { limit: '400' } },
      shown: deErrors.codes.WALK_IN_LIMIT_EXCEEDED.replace('{{limit}}', '400'),
      draftLeft: false,
    },
    {
      step: 'finalize' as const,
      status: 409,
      body: { code: 'SALES_STOCK_INSUFFICIENT', params: { itemNo: 'OF-1', requested: '2', available: '1' } },
      shown: deErrors.codes.SALES_STOCK_INSUFFICIENT.replace('{{itemNo}}', 'OF-1')
        .replace('{{requested}}', '2')
        .replace('{{available}}', '1'),
      draftLeft: true,
    },
    { step: 'settlement' as const, status: 201, body: { payment: { status: 'REJECTED' } }, shown: text.rejected, draftLeft: false },
  ])('names why the $step step was refused', async ({ step, status, body, shown, draftLeft }) => {
    server.refusal = { step, status, body }
    renderPage()
    const dialog = await openDialog()
    fillReceipt(dialog)
    confirm(dialog)

    expect((await within(dialog).findByRole('alert')).textContent).toContain(shown)
    expect(within(dialog).queryByText(text.draftOnly) !== null).toBe(draftLeft)
    const draftLink = within(dialog).queryByRole('link', { name: text.openDraft })
    expect(draftLink?.getAttribute('href') ?? null).toBe(draftLeft ? '/sales/invoices/inv-1/edit' : null)
  })

  it('links to the row of the tax case that has no account (AUT-4866)', async () => {
    server.refusal = {
      step: 'finalize',
      status: 422,
      body: { code: 'ACCOUNTING_MAPPING_INCOMPLETE', params: { taxCase: 'EXPORT', legalEntityId: 'le-1' } },
    }
    renderPage()
    const dialog = await openDialog()
    fillReceipt(dialog)
    confirm(dialog)

    expect((await within(dialog).findByRole('alert')).textContent).toContain(deErrors.taxCaseAccountMissing.EXPORT)
    expect(within(dialog).getByRole('link', { name: deCommon.taxCaseAccount.open }).getAttribute('href')).toContain(
      'legalEntityId=le-1#mapping-rev-tax_case:EXPORT:',
    )
  })

  it('books nothing twice on a double click', async () => {
    renderPage()
    const dialog = await openDialog()
    fillReceipt(dialog)
    const button = within(dialog).getByRole('button', { name: deFinance.register.take })
    fireEvent.click(button)
    fireEvent.click(button)
    await within(dialog).findByText(text.paid.replace('{{number}}', 'RE-1'))
    expect(callsTo('/create-invoice')).toHaveLength(1)
    expect(callsTo('/settlement')).toHaveLength(1)
  })

  it('continues an order whose invoice is already issued', async () => {
    issue()
    server.summary = { ...server.summary, invoice: { id: 'inv-1', number: 'RE-1', status: 'FINALIZED' } }
    renderPage({ ...baseOrder, status: 'INVOICED', invoice: { id: 'inv-1', status: 'FINALIZED', invoice_number: 'RE-1' } }, 'recordPayment')
    const dialog = await openDialog()
    expect(within(dialog).getByText(text.issuedOpen.replace('{{number}}', 'RE-1'))).toBeTruthy()
    fillReceipt(dialog)
    confirm(dialog)
    await within(dialog).findByText(text.paid.replace('{{number}}', 'RE-1'))
    expect(callsTo('/create-invoice')).toHaveLength(0)
    expect(callsTo('/finalize', 'PUT')).toHaveLength(0)
  })

  it('takes a register payment, then shows the receipt; a repeat reuses the movement', async () => {
    server.failures = 1
    server.summary = {
      ...server.summary,
      paymentWay: 'REGISTER',
      registers: [{ id: 'reg-1', name: 'Theke', testEnvironment: false, tseDown: false, country: 'DE' }],
    }
    renderPage()
    const dialog = await openDialog()
    fireEvent.click(within(dialog).getByRole('radio', { name: deFinance.register.both }))
    fireEvent.change(within(dialog).getByLabelText(deFinance.register.cashPart), { target: { value: '20' } })
    confirm(dialog)
    await within(dialog).findByText(text.issuedOpen.replace('{{number}}', 'RE-1'))
    confirm(dialog)

    expect(await within(dialog).findByText(deFinance.register.receipt.title.replace('{{number}}', '7'))).toBeTruthy()
    expect(callsTo('/registers/reg-1')).toHaveLength(1)
    expect(callsTo('/create-invoice')).toHaveLength(1)
    const [first, second] = callsTo('/pay')
    expect(second!.url).toBe(first!.url)
    expect(second!.body).toEqual(first!.body)
    expect(first!.body).toMatchObject({ lines: [{ invoiceId: 'inv-1', amount: '43.20' }], cashAmount: '20.00', cardAmount: '23.20' })
  })

  it('is disabled with the reason while parts are missing', async () => {
    server.stock = 1
    renderPage()
    await waitFor(async () => expect(((await checkoutButton()) as HTMLButtonElement).disabled).toBe(true))
    // What cannot run now does not push the invoice aside.
    expect(invoiceButton().className).toContain('bg-primary')
    expect(screen.getByText(deSales.orders.detail.checkout.reason.parts)).toBeTruthy()
  })

  it('is disabled with the reason while a down payment is unpaid', async () => {
    server.summary = { ...server.summary, blocker: 'DOWN_PAYMENT_UNPAID' }
    renderPage()
    expect(await screen.findByText(deSales.orders.detail.checkout.reason.DOWN_PAYMENT_UNPAID)).toBeTruthy()
    expect(((await checkoutButton()) as HTMLButtonElement).disabled).toBe(true)
  })

  it.each([
    ['without the right to invoice', 'ACCOUNTING' as const, {}],
    ['without the right to record this payment', 'SALES' as const, {}],
    ['when the company takes no cash or card', 'ADMIN' as const, { paymentWay: null }],
    ['when nothing is to pay', 'ADMIN' as const, { amountToPay: '0.00' }],
  ])('is not offered %s', async (_case, role, summary) => {
    auth.role = role
    server.summary = { ...server.summary, ...summary }
    const client = renderPage()
    await waitFor(() => {
      expect(calls.length).toBeGreaterThan(0)
      expect(client.isFetching()).toBe(0)
    })
    expect(screen.queryByRole('button', { name: action })).toBeNull()
    expect(screen.queryByRole('button', { name: deSales.orders.detail.createInvoice }) !== null).toBe(role !== 'ACCOUNTING')
  })

  it('is offered in Cmd+K and opens the same dialog', async () => {
    renderPage()
    await checkoutButton()
    fireEvent.click(await screen.findByTestId('palette-salesOrder.checkout'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByTestId('checkout-amount').textContent).toContain('43,20')
  })
})
