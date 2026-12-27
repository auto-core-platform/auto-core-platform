import { useState } from 'react'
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
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import type { WorkshopOrder } from '@/api/types'
import { SafetyAnswerFields } from './SafetyAnswerFields'
import { SafetyDefectList } from './SafetyDefectList'
import { EMPTY_SAFETY_ANSWER, safetyAnswerGap, toSafetyAnswer, type SafetyDefectAnswer } from './safety-answer'

const REASON_ID = 'safety-answer-reason'

/** AUT-3197: asked before a car with open safety defects is handed over. */
export function SafetyAnswerDialog({
  order,
  onDecision,
}: {
  /** Loaded before the dialog opens, so no answer is given to defects that are not shown. */
  order: WorkshopOrder
  /** The answer, or null when cancelled. */
  onDecision: (answer: SafetyDefectAnswer | null) => void
}) {
  const { t } = useTranslation('workshop')
  const [draft, setDraft] = useState(EMPTY_SAFETY_ANSWER)
  const defects = order.openSafetyDefects ?? []
  const gap = safetyAnswerGap(draft)
  const reason = gap ? t(gap === 'choice' ? 'safetyDefect.choiceRequired' : 'safetyDefect.nameRequired') : null
  return (
    <AlertDialog open onOpenChange={(open) => !open && onDecision(null)}>
      <AlertDialogContent className='max-h-[90dvh] overflow-y-auto'>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('safetyDefect.handoverTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('safetyDefect.title', { count: defects.length })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className='space-y-3 text-sm'>
          <SafetyDefectList defects={defects} tasks={order.tasks} />
          <SafetyAnswerFields value={draft} onChange={setDraft} />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => onDecision(null)}>{t('orderDetail.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            disabled={gap !== null}
            aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
            onClick={() => onDecision(toSafetyAnswer(draft) ?? null)}
          >
            {t('safetyDefect.handoverConfirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
        <DisabledReason id={REASON_ID} reason={reason} className='text-right' />
      </AlertDialogContent>
    </AlertDialog>
  )
}
