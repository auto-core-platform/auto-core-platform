import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchSalesQuotePdf } from '@/api/sales-quotes'
import { accessForRole } from '@/access/test-access'
import type { SalesOrder } from '@/api/types'
import { RecordPage } from '@/components/page/RecordPage'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { createSalesOrderCheckoutAction, createSalesOrderHandOverAction } from '@/features/actions/sales-order-row-actions'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { i18n } from '@/lib/i18n'
import { viennaToday } from '@/lib/remaining-days'
import { deSales } from '@/test/de-sales'
import { salesOrderMainAction } from './sales-order-main-action'
import { SalesOrderLiveTotals, useSalesOrderMainAction } from './SalesOrderTotalsBar'
import type { SalesOrderCheckoutStep } from './use-sales-order-checkout'
import { useSalesOrderSteps } from './use-sales-order-steps'
import { useSalesQuoteSteps } from './use-sales-quote-steps'
import { registerOrderFlush } from './sales-order-edit-flush'
import { summarizeTax } from './sales-order-tax'
import { defaultQuoteValidUntil, salesOrderDisplayStatus } from './sales-quote'

const auth = vi.hoisted(() => ({ role: 'SALES' as 'SALES' | 'ACCOUNTING' }))
const step = vi.hoisted(() => vi.fn())
const running = vi.hoisted(() => ({ value: false }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role) }))
vi.mock('@/api/sales-quotes', () => ({
  useSalesQuoteStep: () => ({ mutateAsync: step }),
  useIsSalesQuoteStepRunning: () => running.value,
  fetchSalesQuotePdf: vi.fn(),
}))
vi.mock('@/api/down-payments', () => ({ useDownPayments: () => ({ data: [] }) }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const quote = (overrides: Partial<SalesOrder> = {}, email: string | null = 'kunde@example.com') =>
  ({
    id: 'so-1',
    order_number: 'SO-1',
    status: 'QUOTE',
    quote_valid_until: `${defaultQuoteValidUntil()}T00:00:00.000Z`,
    customer: { email },
    items: [],
    ...overrides,
  }) as unknown as SalesOrder

/** Yesterday in Vienna, as the API sends a date. */
const expired = () => {
  const day = new Date(`${viennaToday()}T00:00:00.000Z`)
  day.setUTCDate(day.getUTCDate() - 1)
  return { quote_valid_until: day.toISOString() }
}

/** Only the quote steps, as an order would get them. */
function QuoteStepsOnly({ order }: { order: SalesOrder }) {
  return <RecordPage back={{ to: '/sales-orders', label: 'back' }} title={order.order_number} actions={useSalesQuoteSteps(order)}>lines</RecordPage>
}

/** The frame with every step as the page puts them: converting is the main action (AUT-4741). */
function Page({ order, pending }: { order: SalesOrder; pending: boolean }) {
  const access = accessForRole(auth.role)
  const may = { update: auth.role === 'SALES', invoice: false, purchase: false, openSupplierOrder: false, takePayment: false }
  const next = salesOrderMainAction({
    status: order.status, invoiceStatus: null, outstanding: 'none', loading: false, hasItems: true, downPaymentOpen: false, handoverOffered: false,
    supply: 'available', anyInStock: true, orderable: false, may,
  })
  const none = vi.fn()
  const checkout: SalesOrderCheckoutStep = {
    loading: false, offered: false, walkIn: false, reason: null, opened: null, close: none, access, record: order, context: { run: none },
    action: createSalesOrderCheckoutAction(i18n.getFixedT('de', 'sales')),
  }
  const handOver = {
    action: createSalesOrderHandOverAction(i18n.getFixedT('de', 'sales')), record: order, context: { run: none }, access, opening: false, opened: null, close: none,
  }
  const mainAction = useSalesOrderMainAction(order, {
    next, checkout, handOver, supply: { kind: 'available' }, confirming: false, preparedOrderId: null, openDownPaymentId: null, pending,
    linesBlock: pending ? 'saving' : null, onCreateInvoice: none, onOrderParts: none, onConfirmAndOrder: none,
  })
  const { actions } = useSalesOrderSteps(order, {
    next, checkout, handOver, pending, busy: false, advancing: false, editorBlocked: pending, onCreateInvoice: none, onCreatePartialInvoice: none,
  })
  return (
    <RecordPage back={{ to: '/sales-orders', label: 'back' }} title={order.order_number} status={order.status} actions={actions} mainAction={mainAction} totals="live">
      <SalesOrderLiveTotals order={order} totals={{ summary: summarizeTax([]), subtotal: 0, discount: 0 }} outstanding="none" />
    </RecordPage>
  )
}

const renderActions = (order: SalesOrder, pending = false) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Page order={order} pending={pending} />
        <EntityActionConfirmHost />
      </MemoryRouter>
    </QueryClientProvider>,
  )

const button = (name: string) => screen.queryByRole('button', { name })
const moreButton = () => button(deSales.orders.detail.moreActions)
/** PDF and conversion are buttons, mail and rejection stand in the opened "⋯" menu (AUT-4719). */
const openMenu = () => {
  const more = moreButton()
  if (more && !screen.queryByRole('menu')) fireEvent.keyDown(more, { key: 'Enter' })
}
const entry = (name: string) => screen.queryByRole('menuitem', { name })
const text = deSales.orders.quote

describe('useSalesQuoteSteps (AUT-3370)', () => {
  beforeEach(() => {
    auth.role = 'SALES'
    running.value = false
    step.mockReset()
    vi.mocked(fetchSalesQuotePdf).mockReset()
    step.mockResolvedValue({ recipient: 'kunde@example.com' })
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('WHEN the quote is open THEN PDF, e-mail, convert and reject are offered', () => {
    renderActions(quote())
    for (const name of [text.pdf, text.convert]) expect(button(name)).toBeEnabled()
    openMenu()
    for (const name of [text.send, text.reject]) expect(entry(name)).not.toHaveAttribute('aria-disabled')
  })

  it('WHEN the quote is open THEN converting is the main button of the bar, and Ctrl+Enter asks for it', () => {
    renderActions(quote())
    expect(within(screen.getByTestId('document-totals')).getAllByRole('button')).toEqual([button(text.convert)])
    expect(button(text.convert)).toHaveClass('bg-primary')
    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true })
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent(text.convertConfirm)
    expect(step).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: deSales.shared.cancel }))
    expect(step).not.toHaveBeenCalled()
  })

  it('WHEN the window is a phone THEN "⋯" holds every quote step but converting', () => {
    vi.stubGlobal('innerWidth', 390)
    renderActions(quote())
    expect(within(screen.getByTestId('document-totals')).getAllByRole('button')).toEqual([button(text.convert)])
    openMenu()
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([text.send, text.reject, text.pdf])
  })

  it('WHEN a step runs THEN header and bar are locked together', () => {
    running.value = true
    renderActions(quote())
    for (const name of [text.pdf, text.convert]) expect(button(name)).toBeDisabled()
    openMenu()
    for (const name of [text.send, text.reject]) expect(entry(name)).toHaveAttribute('aria-disabled', 'true')
  })

  it.each([[false, 4], [true, 0]])('WHEN a step runs: %s THEN Cmd+K offers %i steps', (value, count) => {
    running.value = value
    renderActions(quote())
    const { result } = renderHook(() => useCurrentRecordActions({ entity: 'sales_order', id: 'so-1' }))
    expect(result.current).toHaveLength(count)
  })

  it('WHEN the record is an order THEN no quote action is shown', () => {
    render(<MemoryRouter><QuoteStepsOnly order={quote({ status: 'DRAFT' })} /></MemoryRouter>)
    expect(screen.queryAllByRole('button')).toEqual([])
  })

  it('WHEN the quote was rejected THEN only the PDF is left', () => {
    renderActions(quote({ status: 'QUOTE_REJECTED' }))
    expect(button(text.pdf)).toBeEnabled()
    expect(button(text.convert)).not.toBeInTheDocument()
    expect(moreButton()).not.toBeInTheDocument()
  })

  it('WHEN the role only reads THEN only the PDF is offered', () => {
    auth.role = 'ACCOUNTING'
    renderActions(quote())
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(button(text.pdf)).toBeInTheDocument()
  })

  it('WHEN the customer has no e-mail THEN sending is disabled and says why', () => {
    renderActions(quote({}, null))
    // The reason is readable without opening the menu.
    expect(screen.getByText(text.sendNoEmail)).toBeInTheDocument()
    openMenu()
    expect(entry(text.send)).toHaveAttribute('aria-disabled', 'true')
    expect(entry(text.send)).toHaveAccessibleDescription(text.sendNoEmail)
    expect(entry(text.reject)).not.toHaveAccessibleDescription()
  })

  it('WHEN an expired quote is converted THEN it warns and accepts the expiry', async () => {
    const order = quote(expired())
    expect(salesOrderDisplayStatus(order)).toBe('QUOTE_EXPIRED')
    renderActions(order)
    expect(screen.getByText(text.sendExpired)).toBeInTheDocument()

    fireEvent.click(button(text.convert)!)
    expect(screen.getByText(text.convertExpired)).toBeInTheDocument()
    expect(step).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByRole('button', { name: text.convert }).at(-1)!)

    await waitFor(() => expect(step).toHaveBeenCalledWith({ id: 'so-1', step: 'convert', body: { acceptExpired: true } }))
  })

  it('WHEN a valid quote is converted THEN no expiry is accepted', async () => {
    renderActions(quote())
    fireEvent.click(button(text.convert)!)
    expect(screen.getByText(text.convertConfirm)).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: text.convert }).at(-1)!)
    await waitFor(() => expect(step).toHaveBeenCalledWith({ id: 'so-1', step: 'convert', body: {} }))
  })

  /** Clicks the action and, where it asks first, confirms it. */
  const run = async (name: string) => {
    if (!button(name)) openMenu()
    const step = button(name) ?? entry(name)!
    fireEvent.click(step)
    // A step from the menu starts once the menu has closed.
    if (step.getAttribute('role') === 'menuitem') await screen.findByRole('alertdialog')
    const confirm = screen.queryByRole('alertdialog')
    if (confirm) fireEvent.click(screen.getAllByRole('button', { name }).at(-1)!)
  }

  it.each([text.pdf, text.send, text.convert, text.reject])(
    'WHEN the line edits cannot be saved THEN "%s" sends no request',
    async (name) => {
      const flush = vi.fn().mockResolvedValue(false)
      const unregister = registerOrderFlush('so-1', flush)
      renderActions(quote())

      await run(name)

      await waitFor(() => expect(flush).toHaveBeenCalled())
      expect(step).not.toHaveBeenCalled()
      expect(fetchSalesQuotePdf).not.toHaveBeenCalled()
      unregister()
    },
  )

  it.each([text.pdf, text.send, text.convert, text.reject])(
    'WHEN line edits are pending THEN they are saved before "%s"',
    async (name) => {
      const calls: string[] = []
      const unregister = registerOrderFlush('so-1', async () => {
        calls.push('flush')
        return true
      })
      step.mockImplementation(async () => {
        calls.push('request')
        return {}
      })
      vi.mocked(fetchSalesQuotePdf).mockImplementation(async () => {
        calls.push('request')
        return new Blob()
      })
      renderActions(quote())

      await run(name)

      await waitFor(() => expect(calls).toEqual(['flush', 'request']))
      unregister()
    },
  )

  it('WHEN the line editor is blocked THEN no quote action can be started', () => {
    renderActions(quote(), true)
    for (const name of [text.pdf, text.convert]) expect(button(name)).toBeDisabled()
    openMenu()
    for (const name of [text.send, text.reject]) expect(entry(name)).toHaveAttribute('aria-disabled', 'true')
  })
})
