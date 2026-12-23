import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useWaiveLoanerFee } from '@/api/loaner-fees'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'

/** Writes off one open loaner cost; the reason is required. */
export function LoanerFeeWaiveDialog({ bookingId, onClose }: { bookingId: string | null; onClose: () => void }) {
  return bookingId ? <WaiveForm bookingId={bookingId} onClose={onClose} /> : null
}

function WaiveForm({ bookingId, onClose }: { bookingId: string; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const waive = useWaiveLoanerFee()
  const [reason, setReason] = useState('')
  const missing = reason.trim() ? null : t('loaner.fees.reasonMissing')

  async function submit(event: FormEvent) {
    event.preventDefault()
    try {
      await waive.mutateAsync({ bookingId, reason: reason.trim() })
      toast.success(t('loaner.fees.waived'))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.toast.saveFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('loaner.fees.waiveTitle')}</DialogTitle>
        </DialogHeader>
        <form className='space-y-4' noValidate onSubmit={submit}>
          <div className='space-y-2'>
            <Label htmlFor='waive-reason'>{t('loaner.fees.reason')}</Label>
            <Input
              id='waive-reason'
              className='h-11'
              maxLength={500}
              aria-required
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <DialogFooter className='gap-2 sm:gap-0'>
            <Button type='button' variant='outline' className='h-11' onClick={onClose}>
              {t('actions.cancel')}
            </Button>
            <div className='space-y-1'>
              <Button
                type='submit'
                className='h-11 w-full'
                disabled={Boolean(missing) || waive.isPending}
                aria-describedby={disabledReasonDescribedBy('waive-reason-missing', missing)}
              >
                {t('loaner.fees.waive')}
              </Button>
              <DisabledReason id='waive-reason-missing' reason={missing} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
