import { useTranslation } from 'react-i18next'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { Button } from '@/components/ui/button'
import { DialogClose, DialogFooter } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'

type Props = {
  offerCheckIn: boolean
  pending: boolean
  submitDisabled: boolean
  /** Visible line under the create button while it is disabled for a user-fixable reason. */
  submitReason: string | null
  submitLabel: string
  onReasonClick?: () => void
  onCreate: () => void
  onCheckInLater: () => void
}

export function IntakeDialogFooter({ offerCheckIn, pending, submitDisabled, submitReason, submitLabel, onReasonClick, onCreate, onCheckInLater }: Props) {
  const { t } = useTranslation('workshop')
  return (
    <DialogFooter className="shrink-0 max-sm:gap-2">
      {/* Closes through the dialog, so entered input is asked about first (AUT-3921). */}
      <DialogClose asChild>
        <Button type="button" variant="outline" disabled={pending}>
          {t('orderIntake.cancel')}
        </Button>
      </DialogClose>
      {offerCheckIn ? (
        <Button type="button" variant="outline" disabled={submitDisabled || pending} onClick={onCheckInLater}>
          {t('orderIntake.checkInLater')}
        </Button>
      ) : null}
      <div className="flex flex-col gap-1 sm:items-end">
        <SubmitButtonPending
          type="button"
          pending={pending}
          label={submitLabel}
          disabled={submitDisabled}
          describedBy={disabledReasonDescribedBy('intake-submit-reason', submitReason)}
          onClick={onCreate}
        />
        <DisabledReason id="intake-submit-reason" reason={submitReason} onClick={onReasonClick} />
      </div>
    </DialogFooter>
  )
}
