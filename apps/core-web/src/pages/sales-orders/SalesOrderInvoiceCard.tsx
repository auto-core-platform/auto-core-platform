import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useInvoice } from '@/api/sales'
import type { SalesOrder } from '@/api/types'
import { useInvoiceCreditContext } from '@/api/useCreditNotes'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { isInvoiceCreditEligible } from '@/features/actions/invoice-actions'
import { createSalesOrderReturnAction, type SalesOrderReturnRecord } from '@/features/actions/sales-order-row-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { canReadCreditNotes } from '@/lib/credit-note-quantity'
import { formatInvoiceNumber } from '@/lib/format/display'
import { formatCurrency } from '@/lib/utils'
import { hasInvoiceBalance } from '@/pages/sales/invoice-balance-display'
import { InvoiceStateBadges } from '@/pages/sales/InvoiceStatusBadge'
import { CreditNoteRows } from '@/pages/sales/RelatedCreditNotesCard'
import { openInvoiceLabelKey, salesOrderInvoiceHref } from './sales-order-invoice-link'

type OrderInvoice = NonNullable<SalesOrder['invoice']>

/**
 * The invoice as its own page reads it. Only an issued invoice has a payment state (a draft or cancelled
 * one keeps its status), and a role without the finance rights never asks the server (no 403).
 */
function useOrderInvoiceState(invoice: OrderInvoice) {
  const access = useAccess()
  const issued = isInvoiceCreditEligible(invoice)
  const detail = useInvoice(issued && can(access, 'invoice.read') ? invoice.id : '')
  const credit = useInvoiceCreditContext(issued && canReadCreditNotes(access) ? invoice.id : '')
  return {
    access,
    issued,
    detail: detail.data,
    credit: credit.data,
    failed: detail.isError || credit.isError,
    reload: () => {
      if (detail.isError) void detail.refetch()
      if (credit.isError) void credit.refetch()
    },
  }
}

type OrderInvoiceState = ReturnType<typeof useOrderInvoiceState>

/** The number with the state badges of the invoice page, and what is still open. */
function InvoiceSummary({ invoice, state }: { invoice: OrderInvoice; state: OrderInvoiceState }) {
  const { t } = useTranslation('sales')
  const { detail, issued } = state
  const open = detail && hasInvoiceBalance(detail) && Number(detail.outstanding_amount) > 0

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-words text-base font-medium">{formatInvoiceNumber(invoice)}</span>
        {issued ? null : <StatusBadge status={invoice.status} />}
        {detail ? <InvoiceStateBadges invoice={detail} coverageStatus={state.credit?.coverageStatus} /> : null}
      </div>
      {open ? (
        <p className="text-sm font-medium">
          {t('orders.detail.invoiceOutstanding', { amount: formatCurrency(Number(detail.outstanding_amount)) })}
        </p>
      ) : null}
    </>
  )
}

/** "Rückgabe" for those who may issue a credit note, else who may; also offered in Cmd+K. */
function InvoiceReturn({ orderId, state }: { orderId: string; state: OrderInvoiceState }) {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const { access, detail: invoice } = state
  const coverageStatus = state.credit?.coverageStatus
  const record = useMemo<SalesOrderReturnRecord>(
    () => ({ id: orderId, invoice, coverageStatus }),
    [orderId, invoice, coverageStatus],
  )
  const action = useMemo(() => createSalesOrderReturnAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  const context = useMemo(() => ({ navigate }), [navigate])
  usePublishCurrentRecordActions('sales_order', record, definitions, context, access, '')

  const needsOthers =
    invoice && isInvoiceCreditEligible(invoice) && coverageStatus !== 'FULLY_CREDITED' && !can(access, 'credit_note.create')

  return (
    <>
      <RegistryActionButton
        action={action}
        record={record}
        runContext={context}
        access={access}
        className="h-auto min-h-10 max-w-full whitespace-normal max-sm:min-h-11"
      />
      {needsOthers ? <p className="text-xs text-muted-foreground">{t('orders.detail.returnGuidance')}</p> : null}
    </>
  )
}

export function SalesOrderInvoiceCard({ orderId, invoice }: { orderId: string; invoice: OrderInvoice }) {
  const { t } = useTranslation('sales')
  const state = useOrderInvoiceState(invoice)
  const creditNotes = state.credit?.creditNotes ?? []

  return (
    <Card data-testid="sales-order-invoice-card">
      <CardHeader className="px-4 pb-1 pt-3">
        <CardTitle className="text-sm font-semibold">{t('orders.detail.invoiceCardTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 px-4 pb-3 text-sm">
        <InvoiceSummary invoice={invoice} state={state} />
        {state.failed ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
            {t('orders.detail.invoiceStateFailed')}
            <Button variant="outline" size="sm" className="max-sm:min-h-11" data-action-exempt="ui-state" onClick={state.reload}>
              {t('orders.detail.invoiceStateReload')}
            </Button>
          </div>
        ) : null}
        {creditNotes.length > 0 ? (
          <div className="space-y-2" data-slot="credit-notes">
            <h3 className="text-sm font-medium">{t('invoices.detail.relatedCreditNotes')}</h3>
            <CreditNoteRows creditNotes={creditNotes} stacked />
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button variant="link" className="h-auto max-w-full justify-start whitespace-normal px-0 text-left max-sm:min-h-11" asChild>
            <Link to={salesOrderInvoiceHref(invoice)}>{t(openInvoiceLabelKey(invoice))}</Link>
          </Button>
          <InvoiceReturn orderId={orderId} state={state} />
        </div>
      </CardContent>
    </Card>
  )
}
