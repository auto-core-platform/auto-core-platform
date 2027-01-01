import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { useCreateDraftInvoice } from '@/api/invoices'
import type { WorkshopOrder } from '@/api/types'
import type { WorkshopOrderCheckout } from '@/api/workshop-order-checkout'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import deFinance from '../../../../../locales/de/finance.json'
import deWorkshop from '../../../../../locales/de/workshop.json'
import enWorkshop from '../../../../../locales/en/workshop.json'
import { WorkshopCheckoutButtons } from './components/WorkshopCheckoutButtons'
import { WorkshopCheckoutDialog } from './components/WorkshopCheckoutDialog'
import { useWorkshopOrderCheckout } from './hooks/useWorkshopOrderCheckout'

const auth = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'ACCOUNTING', denied: [] as string[] }))
vi.mock('@/access/use-access', () => ({
  useAccess: () => {
    const access = accessForRole(auth.role)
    const permissions = new Set(access.permissions)
    for (const denied of auth.denied) permissions.delete(denied as never)
    return { ...access, permissions }
  },
}))
vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const text = deWorkshop.checkoutPay
const finance = deFinance.checkout

const order = {
  id: 'wo-1',
  order_number: 'WO-1',
  status: 'COMPLETED',
  updatedAt: '2026-09-21T00:00:00.000Z',
  invoices: [],
  vehicle: { plate: 'W-123AB' },
  vehicle_handed_over_at: null,
}

const baseSummary = {
  siteId: 'site-1',
  recipientName: 'Erika Muster',
  recipientEmail: null,
  gross: '120.00',
  downPayments: '0.00',
  amountToPay: '120.00',
  paymentWay: 'EXTERNAL_KASSE' as string | null,
  registers: [],
  blockers: [] as string[],
  invoice: null as null | { id: string; number: string | null; status: string },
  createsDrafts: true,
  openDrafts: [] as { costBearer: string; gross: string }[],
  discountTakeover: undefined as WorkshopOrderCheckout['discountTakeover'],
}

let summary: typeof baseSummary
let invoice: { status: string; invoice_number: string | null; outstanding_amount: string } | null
/** Settlement calls that fail before one succeeds. */
let failures: number
let calls: { method: string; url: string }[]

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const writes = () => calls.filter((call) => call.method !== 'GET').map((call) => call.url.split('/').pop())

function answer(url: string, method: string): Response {
  if (url.endsWith('/checkout')) {
    const known = invoice ? { id: 'inv-1', number: invoice.invoice_number, status: invoice.status } : null
    return json({ ...summary, invoice: known, createsDrafts: invoice ? false : summary.createsDrafts })
  }
  if (url.endsWith('/drafts')) {
    invoice = { status: 'DRAFT', invoice_number: null, outstanding_amount: summary.amountToPay }
    return json({ id: 'inv-1', cost_bearer: 'CUSTOMER' }, 201)
  }
  if (url.endsWith('/issue')) {
    invoice = { status: 'FINALIZED', invoice_number: 'RE-1', outstanding_amount: summary.amountToPay }
    return json({ id: 'inv-1', status: 'FINALIZED' })
  }
  if (url.endsWith('/sales/invoices/inv-1')) return json({ id: 'inv-1', total_gross: '120.00', ...invoice })
  if (method === 'POST' && url.endsWith('/settlement')) {
    if (failures > 0) {
      failures -= 1
      return json({ message: 'Kasse nicht erreichbar' }, 500)
    }
    invoice = { ...invoice!, status: 'PAID', outstanding_amount: '0.00' }
    return json({ payment: { status: 'SETTLED_EXTERNAL' } }, 201)
  }
  if (url.endsWith('/wo-1')) return json({ ...order, openSafetyDefects: [] })
  if (url.includes('down-payments')) return json([])
  return json({})
}

beforeEach(() => {
  auth.role = 'ADMIN'
  auth.denied = []
  summary = structuredClone(baseSummary)
  invoice = null
  failures = 0
  calls = []
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const method = init?.method ?? 'GET'
    calls.push({ method, url: String(url) })
    return answer(String(url), method)
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function Palette() {
  const actions = useCurrentRecordActions({ entity: 'workshop_order', id: 'wo-1' })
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

function Page({ current, invalidDiscount }: { current: WorkshopOrder; invalidDiscount?: boolean }) {
  const createDraft = useCreateDraftInvoice()
  const step = useWorkshopOrderCheckout(current, createDraft, invalidDiscount)
  return (
    <>
      {step.offered ? (
        <WorkshopCheckoutButtons
          step={step}
          actionBinding={{ definitions: [], record: current, access: step.access }}
          onToggleCheckout={vi.fn()}
        />
      ) : null}
      <WorkshopCheckoutDialog step={step} />
    </>
  )
}

function renderPage(current: object = order, invalidDiscount?: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const page = (invalid?: boolean) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Page current={current as WorkshopOrder} invalidDiscount={invalid} />
        <Palette />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const view = render(page(invalidDiscount))
  return { setInvalidDiscount: (invalid: boolean) => view.rerender(page(invalid)) }
}

async function openDialog(name: string = text.pay) {
  fireEvent.click(await screen.findByRole('button', { name }))
  return screen.findByRole('dialog')
}

function pay(dialog: HTMLElement) {
  fireEvent.change(within(dialog).getByLabelText(deFinance.settlement.externalReceiptNo), { target: { value: 'K-1' } })
  fireEvent.click(within(dialog).getByRole('button', { name: deFinance.register.take }))
}

const paid = finance.paid.replace('{{number}}', 'RE-1')
const handoverBox = (dialog: HTMLElement) =>
  within(dialog).getByRole('checkbox', { name: deWorkshop.handover.action })
const handovers = () => calls.filter((call) => call.method !== 'GET' && call.url.includes('handover'))
const offered = async () => {
  await waitFor(() => expect(calls.some((call) => call.url.endsWith('/checkout'))).toBe(true))
  // The answer is rendered before anything is asserted as missing.
  await new Promise((resolve) => setTimeout(resolve, 0))
  return screen.queryByRole('button', { name: text.pay })
}

describe('Abrechnen und kassieren on the workshop order (AUT-4738)', () => {
  it('WHEN there is one payer THEN it is invoiced, paid and handed over in one dialog', async () => {
    renderPage()
    const dialog = await openDialog()
    expect(within(dialog).getByTestId('checkout-amount').textContent).toContain('120,00')
    expect(within(dialog).queryByRole('checkbox')).toBeNull()
    pay(dialog)
    expect(await within(dialog).findByText(paid)).toBeTruthy()
    expect(writes()).toEqual(['drafts', 'issue', 'settlement'])

    expect(handoverBox(dialog).getAttribute('aria-checked')).toBe('false')
    fireEvent.click(handoverBox(dialog))
    fireEvent.click(within(dialog).getByRole('button', { name: deFinance.register.receipt.done }))
    await waitFor(() => expect(handovers()).toHaveLength(1))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('WHEN the handover is left unticked THEN the car is not handed over', async () => {
    renderPage()
    const dialog = await openDialog()
    pay(dialog)
    await within(dialog).findByText(paid)
    fireEvent.click(within(dialog).getByRole('button', { name: deFinance.register.receipt.done }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(handovers()).toHaveLength(0)
  })

  it('WHEN there are two payers THEN the draft that stays is named with its amount', async () => {
    summary.openDrafts = [{ costBearer: 'WARRANTY', gross: '312.00' }]
    renderPage()
    const dialog = await openDialog()
    expect(within(dialog).getByTestId('checkout-open-drafts').textContent).toMatch(/^Garantie.€.312,00 bleibt als Entwurf$/)
    expect(within(dialog).getByTestId('checkout-amount').textContent).toContain('120,00')
  })

  it('WHEN the draft takes over a discount THEN the dialog names it and the credited invoice (AUT-4829)', async () => {
    summary.discountTakeover = { invoice_number: 'R-1', type: 'PERCENTAGE', value: '10.00', taken_over: true }
    renderPage()
    const dialog = await openDialog()
    expect(within(dialog).getByTestId('checkout-invoice-discount-takeover')).toHaveTextContent(
      'Rabatt 10 % aus R-1 übernommen',
    )
  })

  it('WHEN the customer pays nothing THEN it is finished without a payment part', async () => {
    summary = { ...summary, gross: '0.00', amountToPay: '0.00', paymentWay: null,
      openDrafts: [{ costBearer: 'WARRANTY', gross: '312.00' }] }
    renderPage()
    const dialog = await openDialog(text.close)
    expect(within(dialog).queryByTestId('checkout-amount')).toBeNull()
    expect(within(dialog).queryByLabelText(deFinance.settlement.externalReceiptNo)).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: text.close }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(writes()).toEqual(['drafts', 'issue'])
  })

  it('WHEN payment fails after issuing THEN the flow continues with the one invoice', async () => {
    failures = 1
    renderPage()
    const dialog = await openDialog()
    pay(dialog)
    expect(await within(dialog).findByText(finance.issuedOpen.replace('{{number}}', 'RE-1'))).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: deFinance.register.take }))
    expect(await within(dialog).findByText(paid)).toBeTruthy()
    expect(writes()).toEqual(['drafts', 'issue', 'settlement', 'settlement'])
  })

  it('WHEN the order was issued before and is opened again THEN only "Kassieren" is left', async () => {
    invoice = { status: 'FINALIZED', invoice_number: 'RE-1', outstanding_amount: '120.00' }
    renderPage({ ...order, status: 'INVOICED', invoices: [{ id: 'inv-1', status: 'FINALIZED' }] })
    const dialog = await openDialog(text.collect)
    expect(within(dialog).getByText(finance.issuedOpen.replace('{{number}}', 'RE-1'))).toBeTruthy()
    pay(dialog)
    await within(dialog).findByText(paid)
    expect(writes()).toEqual(['settlement'])
  })

  it('WHEN checks are open THEN they are shown before the confirmation, which is disabled', async () => {
    summary.blockers = ['EXTRA_WORK_UNCONFIRMED', 'ORDER_NUMBER_MISSING']
    renderPage()
    const dialog = await openDialog()
    const shown = within(dialog).getByTestId('checkout-blockers').textContent
    expect(shown).toContain(text.blocker.EXTRA_WORK_UNCONFIRMED)
    expect(shown).toContain(text.blocker.ORDER_NUMBER_MISSING)
    expect(within(dialog).getByText(text.solveFirst)).toBeTruthy()
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: deFinance.register.take }).disabled).toBe(true)
    expect(writes()).toEqual([])
  })

  it('WHEN the order is stock preparation THEN nothing is asked or offered', async () => {
    renderPage({ ...order, purpose: 'STOCK_PREP' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByRole('button', { name: text.pay })).toBeNull()
    expect(calls).toHaveLength(0)
  })

  it('offers "Rechnung erstellen" without payment beside it and the action in Cmd+K', async () => {
    renderPage()
    expect(await screen.findByTestId('palette-workOrder.checkoutAndPay')).toBeTruthy()
    fireEvent.click(screen.getByTestId('palette-workOrder.checkoutAndPay'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByTestId('checkout-amount').textContent).toContain('120,00')
  })

  it('WHEN a discount is invalid THEN "Abrechnen und kassieren" creates and issues nothing, also from Cmd+K (AUT-4063)', async () => {
    renderPage(order, true)
    const button = await screen.findByRole<HTMLButtonElement>('button', { name: text.pay })

    expect(button.disabled).toBe(true)
    expect(button).toHaveAccessibleDescription(deWorkshop.checkoutSummary.disabledInvalidDiscount)
    fireEvent.click(button)
    fireEvent.click(screen.getByTestId('palette-workOrder.checkoutAndPay'))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(writes()).toEqual([])
  })

  it('WHEN a discount turns invalid under an open dialog THEN confirming creates and issues nothing (AUT-4063)', async () => {
    const page = renderPage()
    const dialog = await openDialog()
    page.setInvalidDiscount(true)
    pay(dialog)

    expect(await within(dialog).findByText(deWorkshop.checkoutSummary.disabledInvalidDiscount)).toBeTruthy()
    expect(writes()).toEqual([])
  })

  it('WHEN the invoice is already issued THEN a left-over entry does not block collecting (AUT-4063)', async () => {
    invoice = { status: 'FINALIZED', invoice_number: 'RE-1', outstanding_amount: '120.00' }
    renderPage({ ...order, status: 'INVOICED', invoices: [{ id: 'inv-1', status: 'FINALIZED' }] }, true)

    expect((await screen.findByRole<HTMLButtonElement>('button', { name: text.collect })).disabled).toBe(false)
  })

  it.each(['invoice.issue', 'invoice.settlement.record'])(
    'WHEN the right %s is missing THEN paying is not offered',
    async (right) => {
      auth.denied = [right]
      renderPage()
      if (right === 'invoice.issue') {
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(screen.queryByRole('button', { name: text.pay })).toBeNull()
        expect(calls.filter((call) => call.url.endsWith('/checkout'))).toHaveLength(0)
      } else {
        expect(await offered()).toBeNull()
      }
    },
  )

  it('WHEN the right to hand over is missing THEN the last step is not offered', async () => {
    auth.denied = ['workshop.ready_email.resend']
    renderPage()
    const dialog = await openDialog()
    pay(dialog)
    await within(dialog).findByText(paid)
    expect(within(dialog).queryByRole('checkbox')).toBeNull()
  })

  it('has German and English texts for every key of the step', () => {
    const keys = (value: object): string[] =>
      Object.entries(value).flatMap(([key, child]) =>
        typeof child === 'string' ? [key] : keys(child as object).map((sub) => `${key}.${sub}`),
      )
    expect(keys(enWorkshop.checkoutPay)).toEqual(keys(deWorkshop.checkoutPay))
  })
})
