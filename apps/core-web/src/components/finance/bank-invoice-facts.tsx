import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatIsoDateOnly } from '@/lib/format'
import { getInvoiceOverdueDays } from '@/lib/invoice-overdue'
import { cn } from '@/lib/utils'

type InvoiceFactsValue = {
  customerName?: string
  invoiceDate?: string
  dueDate?: string
  outstandingAmount: string
}

/** "Customer · invoice date · due date"; a due date that has passed with an open amount is red. */
export function BankInvoiceFacts({ invoice, className }: { invoice: InvoiceFactsValue; className?: string }) {
  const { t } = useTranslation('finance')
  const { customerName, invoiceDate, dueDate, outstandingAmount } = invoice
  // Same cut-off as the invoice list: due today is not overdue, nothing open is never overdue.
  const overdue =
    getInvoiceOverdueDays({ status: 'FINALIZED', due_date: dueDate ?? '', outstanding_amount: outstandingAmount }) > 0
  return (
    <span
      // The separator trails its item, so a wrapped line never starts with a dot.
      className={cn(
        "flex min-w-0 flex-wrap gap-x-1.5 text-sm text-muted-foreground [&>*:not(:last-child)]:after:ml-1.5 [&>*:not(:last-child)]:after:content-['·']",
        className,
      )}
      data-invoice-facts
    >
      {customerName ? <span className="min-w-0 break-words text-foreground">{customerName}</span> : null}
      {invoiceDate ? <span className="tabular-nums">{formatIsoDateOnly(invoiceDate)}</span> : null}
      {dueDate ? (
        <span className={cn('tabular-nums', overdue && 'font-medium text-destructive')} data-overdue={overdue}>
          {t(overdue ? 'bankReconciliation.facts.overdueSince' : 'bankReconciliation.facts.due', {
            date: formatIsoDateOnly(dueDate),
          })}
        </span>
      ) : null}
    </span>
  )
}

/** Invoice number that opens the invoice (incoming bill for a debit) in a new tab; the selection stays. */
export function BankInvoiceLink({
  id,
  invoiceId,
  invoiceNumber,
  isBill,
}: {
  id?: string
  invoiceId: string
  invoiceNumber: string
  isBill: boolean
}) {
  const { t } = useTranslation('finance')
  const route = isBill ? APP_ROUTE_PATHS.purchaseBillDetail : APP_ROUTE_PATHS.salesInvoiceDetail
  return (
    <Link
      id={id}
      to={route.replace(':id', invoiceId)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t('bankReconciliation.facts.openInNewTab', { number: invoiceNumber })}
      className="relative z-10 inline-flex min-w-11 items-center break-all font-semibold text-foreground underline underline-offset-2 max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11"
    >
      {invoiceNumber}
    </Link>
  )
}
