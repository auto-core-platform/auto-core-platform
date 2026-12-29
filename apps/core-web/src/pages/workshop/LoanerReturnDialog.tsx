import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { LoanerBookingHeadline } from './LoanerBookingHeadline'
import { LoanerDamageFollowUpDialog, useLoanerDamageFollowUp } from './LoanerDamageFollowUpDialog'
import { LoanerDiscardPrompt, useLoanerDiscardGuard } from './LoanerDiscardPrompt'
import { LoanerReturnFormFields } from './LoanerReturnFormFields'
import { LoanerReturnHandoverSummary } from './LoanerReturnHandoverSummary'
import type { LoanerReturnTarget } from './loaner-return-summary'
import { LoanerTimeField } from './LoanerTimeField'
import { useLoanerReturnBilling } from './use-loaner-return-billing'
import { useLoanerReturnForm } from './use-loaner-return-form'
import { useLoanerReturnSubmit } from './use-loaner-return-submit'
import { useLoanerReturnTarget } from './use-loaner-return-target'
import { useLoanerReturnTime } from './use-loaner-return-time'

type Props = {
  booking: LoanerReturnTarget | null
  onClose: () => void
}

/** Return protocol with the cost proposal (actual days x daily rate); the form state resets per booking. */
export function LoanerReturnDialog({ booking, onClose }: Props) {
  const target = useLoanerReturnTarget(booking)
  return <LoanerReturnDialogBody key={target?.id ?? 'none'} booking={target} onClose={onClose} />
}

function LoanerReturnDialogBody({ booking, onClose }: Props) {
  const { t } = useTranslation('workshop')
  const { time, preview, previewFailed, previewStale, validateWith } = useLoanerReturnTime(booking)
  const { followUp, offer } = useLoanerDamageFollowUp()
  const form = useLoanerReturnForm(booking, preview)
  const { billing, setBilling, dirty } = useLoanerReturnBilling([form.dirty, time.dirty].some(Boolean))
  const discard = useLoanerDiscardGuard(dirty, onClose)
  const photoReason = form.damage.photoPending ? t('loaner.damage.photoPending') : null
  const { handleSubmit, isPending } = useLoanerReturnSubmit({
    booking,
    preview,
    costForm: form.costForm,
    values: { ...form, billing, time },
    validate: () => validateWith(form.validate),
    onOdometerRejected: form.setServerOdometerError,
    onAmountRejected: form.setServerAmountError,
    onClose,
    onDamageRecorded: offer,
  })

  const saveBlocked = [isPending, previewStale, previewFailed, form.damage.photoPending].some(Boolean)

  return (
    <>
      <LoanerDamageFollowUpDialog followUp={followUp} onClose={onClose} />
      <Dialog open={Boolean(booking) && !followUp} onOpenChange={(open) => !open && discard.requestClose()}>
        <DialogContent className='max-w-lg'>
          <DialogHeader>
            <DialogTitle>{t('loaner.returnTitle')}</DialogTitle>
            {booking ? <LoanerBookingHeadline booking={booking} /> : null}
          </DialogHeader>
          <form className='space-y-4' noValidate onSubmit={handleSubmit}>
            {booking?.odometerOut !== undefined ? (
              <LoanerReturnHandoverSummary booking={booking} preview={preview} diff={form.diff} />
            ) : null}
            <LoanerTimeField id='return-time' label={t('loaner.time.returned')} time={time} />
            <LoanerReturnFormFields
              form={form}
              billing={billing}
              onBillingChange={setBilling}
              booking={booking}
              preview={preview}
              previewFailed={previewFailed}
            />
            <DialogFooter className='gap-2 sm:gap-0'>
              <DialogClose asChild>
                <Button type='button' variant='outline'>
                  {t('actions.cancel')}
                </Button>
              </DialogClose>
              <div className='flex flex-col gap-1 sm:items-end'>
                <Button
                  type='submit'
                  className='h-11 px-6 text-base'
                  disabled={saveBlocked}
                  aria-describedby={disabledReasonDescribedBy('return-save-reason', photoReason)}
                >
                  {t('loaner.saveReturn')}
                </Button>
                <DisabledReason id='return-save-reason' reason={photoReason} />
              </div>
            </DialogFooter>
          </form>
          <LoanerDiscardPrompt guard={discard} />
        </DialogContent>
      </Dialog>
    </>
  )
}
