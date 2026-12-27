import { useTranslation } from 'react-i18next'
import { Scale } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { cn, formatCurrency } from '@/lib/utils'
import { formatSignedCurrency, summarizePriceDeviations } from '../price-deviation'
import type { PurchaseBillFormModel } from '../form-model'
import { useBillDifferences } from '../hooks/useBillDifferences'
import { BillDifferenceFields, useDifferenceDecision } from './BillDifferenceFields'
import { BillPostFooter } from './BillPostFooter'
import { MissingDocumentNotice } from './MissingDocumentNotice'

function differenceTone(difference: number | null) {
  if (difference === null) return 'bg-muted/40'
  if (difference === 0) return 'border-success/40 text-success'
  return 'border-destructive/40 text-destructive'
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

export function PurchaseBillPostDialog({
  form,
  open,
  onOpenChange,
}: {
  form: PurchaseBillFormModel
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation('finance')
  const { totalDifference, isPosting } = form
  const { data: differences = [], isFetching: checking } = useBillDifferences(form.initialData?.id, open, form.flush)
  const decision = useDifferenceDecision(differences, open)
  const hasDifference = totalDifference !== null && totalDifference !== 0
  const deviationSummary = summarizePriceDeviations(form.lines)

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('purchaseBills.form.postConfirmTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            {hasDifference
              ? t('purchaseBills.form.postDifferenceDescription', {
                  difference: formatCurrency(totalDifference),
                })
              : t('purchaseBills.form.postConfirmDescription')}
          </AlertDialogDescription>
          {(deviationSummary.count > 0 || deviationSummary.cheaperCount > 0) && (
            <p
              role="status"
              data-testid="post-price-deviation-summary"
              className="text-sm font-medium text-destructive"
            >
              {[
                deviationSummary.count > 0 &&
                  t('purchaseBills.form.postPriceDeviationSummary', {
                    count: deviationSummary.count,
                    total: formatSignedCurrency(deviationSummary.total),
                  }),
                deviationSummary.cheaperCount > 0 &&
                  t('purchaseBills.form.postPriceCheaperSummary', {
                    count: deviationSummary.cheaperCount,
                    total: formatSignedCurrency(deviationSummary.cheaperTotal),
                  }),
              ]
                .filter(Boolean)
                .join(', ')}
            </p>
          )}
          <MissingDocumentNotice invoice={form.initialData} />
        </AlertDialogHeader>
        <BillDifferenceFields differences={differences} decision={decision} />
        <BillPostFooter
          decision={decision}
          checking={checking}
          pending={isPosting}
          postLabel={hasDifference ? t('purchaseBills.form.postAnyway') : t('actions.postBill')}
          onPost={() => void form.handlePost(decision.choices())}
          onReturn={(reason) => void form.handleReturn(reason)}
        />
      </AlertDialogContent>
    </AlertDialog>
  )
}
