import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { formatIsoDateOnlyLocalized } from '@/lib/format'
import type { PaymentWarning } from './payment-checks'

function WarningLine({ warning }: { warning: PaymentWarning }) {
  const { t, i18n } = useTranslation('finance')
  if (warning.kind === 'BEFORE_INVOICE_DATE') {
    const date = formatIsoDateOnlyLocalized(warning.invoiceDate, i18n.language)
    return <li>{t('settlement.check.beforeInvoiceDate', { date })}</li>
  }
  if (warning.kind === 'OLD_DATE') return <li>{t('settlement.check.oldDate')}</li>
  return (
    <li>
      {t('settlement.check.numberUsed')}{' '}
      {/* A new tab, so the typed payment stays. */}
      <Link
        to={`/sales/invoices/${warning.invoiceId}`}
        target="_blank"
        rel="noopener"
        className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4"
      >
        {warning.invoiceNumber}
      </Link>
    </li>
  )
}

type Props = {
  warnings: PaymentWarning[] | null
  onCancel: () => void
  onConfirm: () => void
}

/** Asks back before an unusual payment date or a reused receipt number is booked (AUT-3327). */
export function PaymentWarningDialog({ warnings, onCancel, onConfirm }: Props) {
  const { t } = useTranslation('finance')
  return (
    <AlertDialog open={warnings !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent className="max-sm:max-w-[calc(100vw-2rem)]">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('settlement.check.title')}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <ul className="space-y-1">
              {warnings?.map((warning, index) => <WarningLine key={index} warning={warning} />)}
            </ul>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11">{t('settlement.check.back')}</AlertDialogCancel>
          <AlertDialogAction className="h-11" onClick={onConfirm}>
            {t('settlement.check.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
