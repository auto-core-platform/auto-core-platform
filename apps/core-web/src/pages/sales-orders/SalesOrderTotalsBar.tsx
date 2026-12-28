import { useEffect, useRef, type ComponentProps, type ComponentType, type ReactNode } from 'react'
import { useIsMutating } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useDownPayments } from '@/api/down-payments'
import { ADVANCE_STATUS_MUTATION_KEY } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { isCustomerBlocked } from '@/components/customers/CustomerBlockBadge'
import { DocumentTotalsBar, vatLinesFromTaxSummary, type DocumentTotalLine } from '@/components/document/DocumentTotalsBar'
import { Button } from '@/components/ui/button'
import { createCounterPartConfirmAndOrderAction, createCounterPartOrderAction } from '@/features/actions/counter-part-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createSalesOrderAdvanceStatusAction,
  createSalesOrderInvoiceAction,
  createSalesOrderPartialInvoiceAction,
} from '@/features/actions/sales-order-row-actions'
import { createSalesQuoteActions } from '@/features/actions/sales-quote-actions'
import { CounterActionButton } from '@/features/counter-parts/CounterActionButton'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatIsoDatePartsLocalized } from '@/lib/format/display'
import { formatCurrency } from '@/lib/utils'
import { salesOrderAmountDue, type Outstanding, type SalesOrderMainAction, type SalesOrderMainActionKind } from './sales-order-main-action'
import { saveOfUnsavedOrder } from './sales-order-edit-flush'
import type { OrderSupply } from './sales-order-line-state'
import type { TaxSummary } from './sales-order-tax'
import { useSalesQuoteRunContext } from './SalesQuoteActions'
import type { SalesOrderCheckoutStep } from './use-sales-order-checkout'
import { useSalesOrderAdvanceStatusHandler } from './use-sales-order-advance-status-handler'

const REASON_ID = 'sales-order-main-action-reason'

/** Live totals of the lines, also while they are being typed. */
export interface SalesOrderTotals {
  summary: TaxSummary
  /** Before the line discounts. */
  subtotal: number
  discount: number
}

export interface SalesOrderBarActions {
  next: SalesOrderMainAction
  checkout: Pick<SalesOrderCheckoutStep, 'action' | 'record' | 'context' | 'reason'>
  supply: OrderSupply
  outstanding: Outstanding
  preparedOrderId: string | null
  /** Invoice of the down payment that is still to be paid. */
  openDownPaymentId: string | null
  /** The lines are being saved or are not valid: nothing goes out from this state. */
  pending: boolean
  /** The order is being confirmed and its supplier order prepared. */
  confirming: boolean
  onCreateInvoice: (order: SalesOrder) => void
  onCreatePartialInvoice: (order: SalesOrder) => void
  onOrderParts: () => void
  onConfirmAndOrder: () => void
}

type ButtonProps = { order: SalesOrder; actions: SalesOrderBarActions; describedBy?: string }

const MAIN = { variant: 'default', size: 'lg', className: 'gap-2 max-md:min-h-11 max-md:px-4' } as const

function InvoiceButton({ order, actions, describedBy }: ButtonProps) {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const access = useAccess()
  return (
    <RegistryActionButton
      {...MAIN}
      action={createSalesOrderInvoiceAction(t)}
      record={order}
      runContext={{ navigate, onCreateInvoice: actions.onCreateInvoice }}
      access={access}
      disabled={actions.pending}
      aria-busy={actions.pending}
      aria-describedby={describedBy}
    />
  )
}

function AdvanceButton({ order, actions, describedBy, main = false }: ButtonProps & { main?: boolean }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const onAdvanceStatus = useSalesOrderAdvanceStatusHandler()
  const advancing = useIsMutating({ mutationKey: ADVANCE_STATUS_MUTATION_KEY }) > 0
  return (
    <RegistryActionButton
      {...MAIN}
      variant={main ? 'default' : 'outline'}
      className={main ? MAIN.className : 'gap-2 max-md:hidden'}
      action={createSalesOrderAdvanceStatusAction(t)}
      record={order}
      runContext={{ onAdvanceStatus }}
      access={access}
      loading={advancing}
      disabled={actions.pending}
      aria-describedby={describedBy}
    />
  )
}

function ConvertButton({ order, actions }: ButtonProps) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const context = useSalesQuoteRunContext()
  const convert = createSalesQuoteActions(t).find((action) => action.id === ENTITY_ACTION_IDS.salesQuoteConvert)!
  return (
    <RegistryActionButton
      {...MAIN}
      action={convert}
      record={order}
      runContext={context}
      access={access}
      disabled={context.pending || actions.pending}
    />
  )
}

function PartialInvoiceButton({ order, actions }: ButtonProps) {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const access = useAccess()
  return (
    <RegistryActionButton
      action={createSalesOrderPartialInvoiceAction(t)}
      record={order}
      runContext={{ navigate, onCreatePartialInvoice: actions.onCreatePartialInvoice }}
      access={access}
      variant="outline"
      size="lg"
      className="max-md:hidden"
      disabled={actions.pending}
      aria-busy={actions.pending}
    />
  )
}

/** Invoice and payment in one dialog (AUT-4731). */
function CheckoutButton({ actions, describedBy, main = false }: ButtonProps & { main?: boolean }) {
  const access = useAccess()
  const { action, record, context, reason } = actions.checkout
  return (
    <RegistryActionButton
      {...MAIN}
      variant={main ? 'default' : 'outline'}
      className={main ? MAIN.className : 'gap-2 max-md:hidden'}
      action={action}
      record={record}
      runContext={context}
      access={access}
      disabled={actions.pending || reason !== null}
      aria-describedby={describedBy}
    />
  )
}

function LinkButton({ to, label, describedBy }: { to: string; label: string; describedBy?: string }) {
  return (
    <Button asChild size="lg" className="max-md:min-h-11 max-md:px-4">
      <Link to={to} aria-describedby={describedBy}>{label}</Link>
    </Button>
  )
}

function CounterButton({ actions, describedBy, ...props }: Pick<ButtonProps, 'actions' | 'describedBy'> & Pick<ComponentProps<typeof CounterActionButton>, 'createAction' | 'onRun'>) {
  const { pending, confirming } = actions
  return <CounterActionButton {...MAIN} {...props} enabled={!pending && !confirming} loading={confirming} aria-describedby={describedBy} />
}

/** Leads to the invoice that is to be paid. */
function InvoiceLink({ invoiceId, label, describedBy }: { invoiceId?: string | null; label: string; describedBy?: string }) {
  return <LinkButton to={APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', invoiceId ?? '')} label={label} describedBy={describedBy} />
}

function SupplierOrderLink({ actions, describedBy }: ButtonProps) {
  const { t } = useTranslation('sales')
  const to = APP_ROUTE_PATHS.purchaseOrderDetail.replace(':id', actions.preparedOrderId ?? '')
  return <LinkButton to={to} label={t('orders.detail.next.openSupplierOrder')} describedBy={describedBy} />
}

function DownPaymentLink({ actions, describedBy }: ButtonProps) {
  const { t } = useTranslation('sales')
  return <InvoiceLink invoiceId={actions.openDownPaymentId} label={t('orders.detail.next.openDownPayment')} describedBy={describedBy} />
}

function PaymentLink({ order, describedBy }: ButtonProps) {
  const { t } = useTranslation('sales')
  return <InvoiceLink invoiceId={order.invoice?.id} label={t('orders.detail.next.recordPayment')} describedBy={describedBy} />
}

/** The button of each main action; which one it is, `salesOrderMainAction` decides. */
const MAIN_BUTTONS: Record<SalesOrderMainActionKind, ComponentType<ButtonProps>> = {
  convertQuote: ConvertButton,
  advance: (props) => <AdvanceButton {...props} main />,
  confirmAndOrder: ({ actions, describedBy }) => (
    <CounterButton
      createAction={createCounterPartConfirmAndOrderAction}
      actions={actions}
      describedBy={describedBy}
      onRun={actions.onConfirmAndOrder}
    />
  ),
  orderParts: ({ actions, describedBy }) => (
    <CounterButton createAction={createCounterPartOrderAction} actions={actions} describedBy={describedBy} onRun={actions.onOrderParts} />
  ),
  openSupplierOrder: SupplierOrderLink,
  openDownPayment: DownPaymentLink,
  createInvoice: InvoiceButton,
  openInvoiceDraft: InvoiceButton,
  recordPayment: PaymentLink,
  checkout: (props) => <CheckoutButton {...props} main />,
}

const isOverlayOpen = () => document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]') !== null

/** Notes save their own text with Ctrl+Enter; the one-line description of an order line has nothing to save that way. */
const keepsShortcut = (target: EventTarget | null) =>
  target instanceof HTMLTextAreaElement && !target.hasAttribute('data-main-action-shortcut')

function pressMain(main: HTMLElement) {
  main.focus()
  main.click()
}

/**
 * Ctrl+Enter presses the main action from anywhere on the page, but not through an open dialog or menu. While the button
 * waits for unsaved lines it saves them first, and then presses the button if it is still the same step.
 */
function useMainActionShortcut(orderId: string, pending: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  /** Id of the step to press once the lines are saved. */
  const waiting = useRef<string | null>(null)

  useEffect(() => {
    const saveFirst = async (step: string | undefined) => {
      const save = saveOfUnsavedOrder(orderId)
      if (!save || !step || waiting.current) return
      waiting.current = step
      if (!(await save().catch(() => null))) waiting.current = null
    }
    const press = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.repeat) return
      if (keepsShortcut(event.target) || isOverlayOpen()) return
      const main = ref.current?.querySelector<HTMLElement>('button, a[href]')
      if (!main) return
      event.preventDefault()
      event.stopPropagation()
      if (main.matches(':disabled')) void saveFirst(main.dataset.actionId)
      else pressMain(main)
    }
    // Captured: a focused menu button would open on Enter first.
    window.addEventListener('keydown', press, true)
    return () => window.removeEventListener('keydown', press, true)
  }, [orderId])

  useEffect(() => {
    if (pending || !waiting.current) return
    const main = ref.current?.querySelector<HTMLElement>('button:not([disabled])')
    const isSameStep = main?.dataset.actionId === waiting.current
    waiting.current = null
    if (main && isSameStep && !isOverlayOpen()) pressMain(main)
  }, [pending])
  return ref
}

/** The invoice draft stays possible; issuing it is what the block of the payer refuses (AUT-3361, AUT-3337). */
function isInvoiceRefused({ bill_to_customer: payer, customer }: SalesOrder): boolean {
  return isCustomerBlocked((payer ?? customer).block_level)
}

function useReason(order: SalesOrder, { next, supply }: SalesOrderBarActions): string | null {
  const { t, i18n } = useTranslation('sales')
  if (next.reason === 'onTheWay' && supply.kind === 'ordered') {
    const day = supply.overdueSince ?? supply.expected
    if (!day) return t('orders.detail.next.reason.onTheWay')
    const date = formatIsoDatePartsLocalized(day, i18n.language, { weekday: 'short', day: '2-digit', month: '2-digit' })
    return t(supply.overdueSince ? 'orders.detail.next.reason.late' : 'orders.detail.next.reason.arrives', { date })
  }
  if (next.reason) return t(`orders.detail.next.reason.${next.reason}`)
  if ((next.main === 'createInvoice' || next.main === 'openInvoiceDraft') && isInvoiceRefused(order)) {
    return t('orders.detail.createInvoiceBlocked')
  }
  return null
}

/** Down payments and what is left; nothing while neither differs from gross. */
function useDue(order: SalesOrder, gross: number | null, outstanding: Outstanding) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const { data: payments = [] } = useDownPayments({ salesOrderId: order.id }, can(access, 'invoice.read'))
  if (gross === null) return undefined
  const { paid, requested, due } = salesOrderAmountDue(gross, payments, outstanding)
  if (due === null || (paid === 0 && requested === 0 && outstanding === 'none')) return undefined
  const lines: DocumentTotalLine[] = []
  if (paid > 0) lines.push({ id: 'paid', label: t('orders.totals.downPayment'), text: `−${formatCurrency(paid)}`, testId: 'order-total-down-payment' })
  if (requested > 0) {
    lines.push({ id: 'requested', label: t('orders.totals.downPaymentOpen'), text: formatCurrency(requested), testId: 'order-total-down-payment-open' })
  }
  const total: DocumentTotalLine = {
    id: 'due',
    label: t(due < 0 ? 'orders.totals.credit' : 'orders.totals.due'),
    text: formatCurrency(Math.abs(due)),
    testId: 'order-total-due',
  }
  return { lines, total }
}

function MainArea({ order, actions, describedBy, checkoutDescribedBy }: ButtonProps & { checkoutDescribedBy?: string }): ReactNode {
  const { next } = actions
  const ref = useMainActionShortcut(order.id, actions.pending)
  const MainButton = next.main && MAIN_BUTTONS[next.main]
  if (order.status === 'CANCELLED') return null
  return (
    <div className="flex min-h-10 flex-wrap items-center gap-2 md:justify-end">
      {next.beside === 'partialInvoice' ? <PartialInvoiceButton order={order} actions={actions} /> : null}
      {next.beside === 'advance' ? <AdvanceButton order={order} actions={actions} /> : null}
      {next.beside === 'checkout' ? <CheckoutButton order={order} actions={actions} describedBy={checkoutDescribedBy} /> : null}
      <div ref={ref} className="contents" data-testid="sales-order-main-action">
        {MainButton ? <MainButton order={order} actions={actions} describedBy={describedBy} /> : null}
      </div>
    </div>
  )
}

/** End of the sales order: the amounts, what is still to pay, and the one main action of the page (AUT-4741). */
export function SalesOrderTotalsBar({
  order,
  totals: { summary, subtotal, discount },
  actions,
}: {
  order: SalesOrder
  totals: SalesOrderTotals
  actions: SalesOrderBarActions
}) {
  const { t } = useTranslation('sales')
  const due = useDue(order, summary.complete ? summary.gross : null, actions.outstanding)
  const mainReason = useReason(order, actions)
  // One line of text: what is said about the main action goes first.
  const checkoutReason = !mainReason && actions.next.beside === 'checkout' ? actions.checkout.reason : null
  return (
    <DocumentTotalsBar
      label={t('orders.totals.label')}
      compactOnPhone
      className="mt-auto"
      leading={
        discount > 0.004
          ? [
              { id: 'subtotal', label: t('orders.create.subtotal'), text: formatCurrency(subtotal) },
              { id: 'discount', label: t('orders.create.columns.discount'), text: `−${formatCurrency(discount)}`, testId: 'sales-order-discount-total' },
            ]
          : undefined
      }
      net={{ id: 'net', label: t('orders.totals.net'), text: formatCurrency(summary.net), testId: 'order-total-net' }}
      netStands={order.customer.type === 'COMPANY'}
      vat={vatLinesFromTaxSummary(summary, (rate) => t('orders.totals.tax', { rate }), formatCurrency).map((line) => ({
        ...line,
        testId: `order-total-tax-${line.id}`,
      }))}
      gross={{
        id: 'gross',
        label: t('orders.totals.gross'),
        text: summary.complete ? formatCurrency(summary.gross) : '–',
        testId: 'order-total-gross',
      }}
      due={due}
      hint={
        summary.complete ? null : (
          <p className="text-xs text-muted-foreground" data-testid="order-total-gross-reason">
            {t('orders.totals.grossPendingLine')}
          </p>
        )
      }
      primaryAction={
        <MainArea
          order={order}
          actions={actions}
          describedBy={mainReason ? REASON_ID : undefined}
          checkoutDescribedBy={checkoutReason ? REASON_ID : undefined}
        />
      }
      disabledReason={{ id: REASON_ID, text: mainReason ?? checkoutReason }}
    />
  )
}
