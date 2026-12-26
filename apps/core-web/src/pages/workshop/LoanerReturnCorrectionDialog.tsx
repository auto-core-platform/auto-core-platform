import { useTranslation } from 'react-i18next'
import { getLoanerBookingCustomerLabel, useLoanerLastReturn, type LoanerBooking } from '@/api/loaner-vehicles'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { formatDateTime } from '@/lib/format'
import { LoanerDamageSection } from './LoanerDamageSection'
import { LoanerFeeCorrectionNotice } from './LoanerFeeCorrectionNotice'
import { LoanerFuelField } from './LoanerFuelField'
import { LoanerTimeField } from './LoanerTimeField'
import { LoanerDamageField, LoanerNumberField } from './LoanerProtocolFields'
import { LoanerReturnJumpConfirm } from './LoanerReturnJumpConfirm'
import { useLoanerReturnCorrection } from './use-loaner-return-correction'

/** Corrects km, fuel and damages of the vehicle's last return; the old values stay in the booking note. */
export function LoanerReturnCorrectionDialog({ vehicleId, onClose }: { vehicleId: string; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('loaner.correction.title')}</DialogTitle>
        </DialogHeader>
        <CorrectionBody vehicleId={vehicleId} onClose={onClose} />
      </DialogContent>
    </Dialog>
  )
}

function CorrectionBody({ vehicleId, onClose }: { vehicleId: string; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const { data, isError } = useLoanerLastReturn(vehicleId)
  if (isError) {
    return (
      <p role='alert' className='text-sm text-destructive'>
        {t('loaner.correction.loadFailed')}
      </p>
    )
  }
  if (!data) return <p className='text-sm text-muted-foreground'>{t('loaner.correction.loading')}</p>
  if (!data.booking) return <p className='text-sm text-muted-foreground'>{t('loaner.correction.empty')}</p>
  return <CorrectionForm key={data.booking.id} booking={data.booking} onClose={onClose} />
}

function CorrectionForm({ booking, onClose }: { booking: LoanerBooking; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const form = useLoanerReturnCorrection(booking, onClose)
  const photoReason = form.damage.photoPending ? t('loaner.damage.photoPending') : null
  const disabledReason = photoReason ?? (form.reason.trim() === '' ? t('loaner.correction.reasonMissing') : null)
  if (form.keptFee) return <LoanerFeeCorrectionNotice fee={form.keptFee} />
  return (
    <form className='space-y-4' noValidate onSubmit={form.handleSubmit}>
      <p className='text-sm text-muted-foreground' data-testid='loaner-correction-booking'>
        {getLoanerBookingCustomerLabel(booking)}
        {booking.returnedAt ? ` · ${formatDateTime(booking.returnedAt)}` : null}
      </p>
      <LoanerTimeField id='correction-handed-over' label={t('loaner.time.handedOver')} time={form.handedOver} />
      <LoanerTimeField id='correction-returned' label={t('loaner.time.returned')} time={form.returned} />
      <LoanerNumberField
        id='correction-odometer'
        label={t('loaner.odometer')}
        value={form.odometer}
        error={form.errors.odometer}
        errorText={form.serverError ?? undefined}
        onChange={form.setOdometer}
      />
      <LoanerReturnJumpConfirm state={form.jump} />
      <LoanerFuelField id='correction-fuel' value={form.fuel} error={form.errors.fuel} onChange={form.setFuel} />
      <LoanerDamageSection
        vehicleId={booking.loanerVehicleId}
        capture={form.damage}
        newTitleKey='loaner.damage.newAtReturn'
      />
      <LoanerDamageField value={form.damageNotes} onChange={form.setDamageNotes} />
      <div className='space-y-2'>
        <Label htmlFor='correction-reason'>{t('loaner.correction.reason')}</Label>
        <Textarea
          id='correction-reason'
          className='text-base md:text-sm'
          aria-required
          maxLength={500}
          value={form.reason}
          onChange={(event) => form.setReason(event.target.value)}
        />
      </div>
      <p className='text-sm text-muted-foreground'>{t('loaner.correction.costHint')}</p>
      <DialogFooter className='gap-2 sm:gap-0'>
        <DialogClose asChild>
          <Button type='button' variant='outline' className='h-11'>
            {t('actions.cancel')}
          </Button>
        </DialogClose>
        <div className='flex flex-col gap-1'>
          <Button
            type='submit'
            className='h-11 px-6 text-base'
            disabled={Boolean(disabledReason) || form.isPending}
            aria-describedby={disabledReason ? 'correction-disabled-reason' : undefined}
          >
            {t('loaner.correction.save')}
          </Button>
          <DisabledReason id='correction-disabled-reason' reason={disabledReason} />
        </div>
      </DialogFooter>
    </form>
  )
}
