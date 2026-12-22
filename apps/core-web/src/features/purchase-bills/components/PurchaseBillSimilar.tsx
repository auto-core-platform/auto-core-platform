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
import type { SimilarBillMatch } from '@/api/usePurchaseBillDuplicate'
import { formatDate } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'

/** Number, date and amount of the existing bill that looks like the one being entered. */
export function SimilarBillText({ match }: { match: SimilarBillMatch }) {
  const { t } = useTranslation('finance')
  return t('purchaseBills.form.similarBill', {
    number: match.vendorInvoiceNumber,
    date: formatDate(match.invoiceDate),
    amount: formatCurrency(match.totalAmount),
    interpolation: { escapeValue: false },
  })
}

/** AUT-3253: a similar bill is allowed, but only after the user has confirmed it. */
export function PurchaseBillSimilarDialog({
  match,
  onAnswer,
}: {
  match: SimilarBillMatch | null
  onAnswer: (createAnyway: boolean) => void
}) {
  const { t } = useTranslation('finance')
  if (!match) return null
  return (
    <AlertDialog open onOpenChange={(open) => !open && onAnswer(false)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('purchaseBills.form.similarBillTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            <SimilarBillText match={match} />
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Link
          to={`/purchase-bills/${match.id}`}
          target="_blank"
          rel="noopener"
          className="inline-flex min-h-11 items-center text-sm font-medium underline"
        >
          {t('purchaseBills.form.duplicateBillOpen')}
        </Link>
        <AlertDialogFooter>
          <AlertDialogCancel className="max-md:min-h-11">{t('actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction className="max-md:min-h-11" onClick={() => onAnswer(true)}>
            {t('purchaseBills.form.similarBillConfirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
