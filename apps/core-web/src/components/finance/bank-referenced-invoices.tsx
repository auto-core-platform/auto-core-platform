import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { BankReferencedInvoice } from '@/api/useBankReconciliation'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

const REFUND_REASONS: ReadonlySet<string> = new Set(['PAID', 'CREDITED'])

function ReferencedInvoiceRow({ invoice }: { invoice: BankReferencedInvoice }) {
  const { t } = useTranslation('finance')
  return (
    <li
      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
      data-referenced-invoice={invoice.invoiceNumber}
    >
      <span className="min-w-0 break-words">
        {t(`bankReconciliation.referenced.reasons.${invoice.reason}`, {
          number: invoice.invoiceNumber,
          creditNotes: invoice.creditNoteNumbers.join(', '),
        })}
        {REFUND_REASONS.has(invoice.reason) ? ` ${t('bankReconciliation.referenced.refundHint')}` : ''}
      </span>
      {invoice.invoiceId ? (
        <Link
          to={APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', invoice.invoiceId)}
          className="inline-flex shrink-0 items-center font-medium underline underline-offset-2 max-sm:min-h-11"
        >
          {t('bankReconciliation.referenced.open')}
        </Link>
      ) : null}
    </li>
  )
}

/** Invoice numbers named in the reference that cannot be allocated, with reason and link. */
export function ReferencedInvoicesNotice({
  invoices,
}: {
  invoices: readonly BankReferencedInvoice[]
}) {
  const { t } = useTranslation('finance')
  if (invoices.length === 0) return null
  return (
    <div
      className="space-y-1 rounded-md border border-border bg-muted/40 p-3 text-sm text-foreground"
      role="status"
      data-referenced-invoices
    >
      <h2 className="font-semibold">{t('bankReconciliation.referenced.heading')}</h2>
      <ul className="space-y-1">
        {invoices.map((invoice) => (
          <ReferencedInvoiceRow key={invoice.invoiceNumber} invoice={invoice} />
        ))}
      </ul>
    </div>
  )
}
