import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { AlertDialogAction, AlertDialogCancel, AlertDialogFooter } from '@/components/ui/alert-dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import type { DifferenceDecision } from './BillDifferenceFields'

const BLOCK_KEYS = {
  choose: 'purchaseBills.differences.chooseFirst',
  reason: 'purchaseBills.differences.reasonFirst',
  checking: 'purchaseBills.differences.checking',
} as const

/** Post the bill, or return it to the supplier when one difference is marked as a wrong bill. */
export function BillPostFooter({
  decision,
  checking = false,
  blockedReason = null,
  pending,
  postLabel,
  onPost,
  onPostAndNext,
  onReturn,
}: {
  decision: DifferenceDecision
  checking?: boolean
  /** Another reason why the bill cannot be posted; giving it back stays possible (AUT-4302). */
  blockedReason?: string | null
  pending: boolean
  postLabel: string
  onPost: () => void
  /** Adds "post and next" for the form that can start another bill (AUT-3261). */
  onPostAndNext?: () => void
  onReturn: (reason: string) => void
}) {
  const { t } = useTranslation('finance')
  const reasonId = useId()
  const block = checking ? 'checking' : decision.block
  const postReason = checking || decision.wrongBill ? null : blockedReason
  const reason = postReason ?? (block ? t(BLOCK_KEYS[block]) : null)
  return (
    <AlertDialogFooter className="gap-2 sm:items-start">
      <AlertDialogCancel className="min-h-11 sm:min-h-10">{t('actions.cancel')}</AlertDialogCancel>
      <div className="flex min-w-0 flex-col gap-1 sm:items-end">
        {/* Wraps: with the longer "round to document total" label the buttons do not fit in one row. */}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
          <AlertDialogAction
            className="min-h-11 sm:min-h-10"
            onClick={() => (decision.wrongBill ? onReturn(decision.reason.trim()) : onPost())}
            disabled={pending || reason !== null}
            aria-busy={pending}
            aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
          >
            {pending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {decision.wrongBill ? t('purchaseBills.differences.returnBill') : postLabel}
          </AlertDialogAction>
          {onPostAndNext && !decision.wrongBill && (
            <AlertDialogAction
              className="min-h-11 sm:min-h-10"
              onClick={onPostAndNext}
              disabled={pending || reason !== null}
              aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
            >
              {t('purchaseBills.form.postAndNext')}
            </AlertDialogAction>
          )}
        </div>
        <DisabledReason id={reasonId} reason={reason} />
      </div>
    </AlertDialogFooter>
  )
}
