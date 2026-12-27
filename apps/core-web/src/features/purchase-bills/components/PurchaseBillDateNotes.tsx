import { useTranslation } from 'react-i18next'
import type { InvoiceDateIssue } from '../date-plausibility'

export const INVOICE_DATE_NOTE_ID = 'invoiceDate-note'
export const DUE_DATE_NOTE_ID = 'dueDate-note'

const INVOICE_DATE_TEXTS = {
  outOfRange: 'purchaseBills.form.invoiceDateOutOfRange',
  future: 'purchaseBills.form.invoiceDateInFuture',
  olderThan12Months: 'purchaseBills.form.invoiceDateOld',
  previousYear: 'purchaseBills.form.invoiceDatePreviousYear',
} as const

/** AUT-3267: red when the date is refused, otherwise a yellow hint that does not block saving. */
export function InvoiceDateNote({ issue }: { issue: InvoiceDateIssue | null }) {
  const { t } = useTranslation('finance')
  if (!issue) return null
  const refused = issue === 'outOfRange'
  return (
    <p
      id={INVOICE_DATE_NOTE_ID}
      role={refused ? 'alert' : 'status'}
      className={refused ? 'text-sm text-destructive' : 'text-sm font-medium text-warning'}
    >
      {t(INVOICE_DATE_TEXTS[issue])}
    </p>
  )
}

export function DueDateFarNote({ show }: { show: boolean }) {
  const { t } = useTranslation('finance')
  if (!show) return null
  return (
    <p id={DUE_DATE_NOTE_ID} role="status" className="text-sm font-medium text-warning">
      {t('purchaseBills.form.dueDateFarAfterInvoiceDate')}
    </p>
  )
}
