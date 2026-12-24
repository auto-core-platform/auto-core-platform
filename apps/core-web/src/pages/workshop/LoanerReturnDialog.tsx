import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLoanerReturnCostPreview } from '@/api/loaner-vehicles'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { LoanerDamageFollowUpDialog, useLoanerDamageFollowUp } from './LoanerDamageFollowUpDialog'
import type { LoanerReturnBilling } from './LoanerReturnBillingFields'
import { LoanerReturnFormFields } from './LoanerReturnFormFields'
import { LoanerReturnHandoverSummary } from './LoanerReturnHandoverSummary'
import type { LoanerReturnTarget } from './loaner-return-summary'
import { useLoanerReturnForm } from './use-loaner-return-form'
import { useLoanerReturnSubmit } from './use-loaner-return-submit'

type Props = {
  booking: LoanerReturnTarget | null
  onClose: () => void
}

/** Return protocol with the cost proposal (actual days x daily rate); the form state resets per booking. */
export function LoanerReturnDialog({ booking, onClose }: Props) {
  return <LoanerReturnDialogBody key={booking?.id ?? 'none'} booking={booking} onClose={onClose} />
}

function LoanerReturnDialogBody({ booking, onClose }: Props) {
  const { t } = useTranslation('workshop')
  const { data: preview, isError: previewFailed } = useLoanerReturnCostPreview(booking?.id ?? null)
  const { followUp, offer } = useLoanerDamageFollowUp()
  const form = useLoanerReturnForm(booking, preview)
  const [billing, setBilling] = useState<LoanerReturnBilling>({ orderId: '', ownInvoice: false })
  const { handleSubmit, isPending } = useLoanerReturnSubmit({
    booking,
    preview,
    costForm: form.costForm,
    values: { ...form, billing },
    validate: form.validate,
    onOdometerRejected: form.setServerOdometerError,
    onAmountRejected: form.setServerAmountError,
    onClose,
    onDamageRecorded: offer,
  })

  return (
    <>
      <LoanerDamageFollowUpDialog followUp={followUp} onClose={onClose} />
      <Dialog open={Boolean(booking) && !followUp} onOpenChange={(open) => !open && onClose()}>
        <DialogContent className='max-w-lg'>
          <DialogHeader>
            <DialogTitle>{t('loaner.returnTitle')}</DialogTitle>
          </DialogHeader>
          <form className='space-y-4' noValidate onSubmit={handleSubmit}>
            {booking?.odometerOut !== undefined ? (
              <LoanerReturnHandoverSummary booking={booking} preview={preview} diff={form.diff} />
            ) : null}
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
              <Button type='submit' className='h-11 px-6 text-base' disabled={isPending || previewFailed}>
                {t('loaner.saveReturn')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
