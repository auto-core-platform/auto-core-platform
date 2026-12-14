import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { checkInCompleteBlocker } from './check-in-complete-blocker'
import { checkInCompleteReasonText } from './check-in-complete-reason'
import type { CheckInDraftSnapshot } from './check-in-draft'

type Props = {
  draft: CheckInDraftSnapshot
  tyreMeasurementPending: boolean
  acknowledged: boolean
  signedByName: string
  hasSignature: boolean
  pending: boolean
  onComplete: () => void
}

/** "Annahme abschließen": disabled while something is missing, with the reason as a visible line under it. */
export function CheckInCompleteAction({ pending, onComplete, ...input }: Props) {
  const { t } = useTranslation('workshop')
  const blocker = checkInCompleteBlocker(input)
  const reason = checkInCompleteReasonText(t, blocker)
  return (
    <div className="flex flex-col gap-1 sm:items-end">
      <Button
        type="button"
        className="min-h-11"
        data-testid="check-in-complete"
        disabled={pending || blocker !== null}
        aria-describedby={disabledReasonDescribedBy('check-in-complete-reason', reason)}
        onClick={onComplete}
      >
        {pending ? t('checkIn.complete.pending') : t('checkIn.complete.action')}
      </Button>
      <DisabledReason id="check-in-complete-reason" reason={reason} />
    </div>
  )
}
