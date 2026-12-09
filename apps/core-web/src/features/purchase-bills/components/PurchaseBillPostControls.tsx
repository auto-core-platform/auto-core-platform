import { useTranslation } from 'react-i18next'
import { Loader2, Scale } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { cn, formatCurrency } from '@/lib/utils'
import type { PurchaseBillFormModel } from '../form-model'

function differenceTone(difference: number | null) {
  if (difference === null) return 'bg-muted/40'
  if (difference === 0) return 'border-success/30 bg-success/10 text-success'
  return 'border-destructive/30 bg-destructive/10 text-destructive'
}

export function PurchaseBillDifferenceTile({ difference }: { difference: number | null }) {
  const { t } = useTranslation('finance')
  return (
    <div
      data-testid="bill-difference-tile"
      className={cn('rounded-xl border px-3 py-2', differenceTone(difference))}
    >
      <div className="flex items-center gap-1.5 text-xs">
        <Scale className="h-3.5 w-3.5" />
        <span>{t('purchaseBills.form.summaryDifference')}</span>
      </div>
      <div className="mt-1 text-sm font-semibold">
        {difference === null ? '–' : formatCurrency(difference)}
      </div>
    </div>
  )
}

export function PurchaseBillPostDialog({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  const { totalDifference, isPending, isPosting } = form
  const hasDifference = totalDifference !== null && totalDifference !== 0
  const spinner = isPosting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="default" className="bg-info hover:bg-info/90 max-md:min-h-11" disabled={isPending} aria-busy={isPosting}>
          {spinner}
          {t('actions.postBill')}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('purchaseBills.form.postConfirmTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            {hasDifference
              ? t('purchaseBills.form.postDifferenceDescription', {
                  difference: formatCurrency(totalDifference),
                })
              : t('purchaseBills.form.postConfirmDescription')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={() => void form.handlePost()} disabled={isPosting} aria-busy={isPosting}>
            {spinner}
            {hasDifference ? t('purchaseBills.form.postAnyway') : t('actions.postBill')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
