import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useHandOverLoanerBooking } from '@/api/loaner-vehicles'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { getErrorMessage } from '@/lib/error-utils'
import { LoanerHandOverOdometerField } from './LoanerHandOverOdometerField'
import { LoanerDamageSection } from './LoanerDamageSection'
import { LoanerDiscardPrompt, useLoanerDiscardGuard } from './LoanerDiscardPrompt'
import { toDamagePayload } from './loaner-damage'
import { useLoanerHandoverDamage } from './use-loaner-handover-damage'
import { LoanerHandOverPickerlHint } from './LoanerHandOverPickerlHint'
import { useLoanerHandOverPickerl } from './use-loaner-handover-pickerl'
import { LoanerFuelField } from './LoanerFuelField'
import { LoanerLicenceField } from './LoanerProtocolFields'
import { useLoanerHandOverOdometer } from './use-loaner-handover-odometer'
import { hasLoanerProtocolErrors, validateLoanerProtocol, type LoanerProtocolErrors } from './loaner-protocol-validation'
import { LoanerTimeField } from './LoanerTimeField'
import { useLoanerActualTime } from './use-loaner-actual-time'
import { LoanerEarlyHandoverConfirm } from './LoanerEarlyHandoverConfirm'
import { useLoanerEarlyHandover } from './use-loaner-early-handover'
import { usePhotoPendingReason } from './use-photo-pending-reason'
import { LoanerDriverSection } from './LoanerDriverSection'
import { LoanerHandOverEndField } from './LoanerHandOverEndField'
import { useLoanerHandOverEnd } from './use-loaner-hand-over-end'
import { loanerDriversPayload } from './loaner-drivers'
import { useLoanerDrivers } from './use-loaner-drivers'
import { Textarea } from '@/components/ui/textarea'
import { LoanerSignDialog } from './LoanerSignDialog'
import { buildLoanerHandOverData, isOdometerTouched } from './loaner-hand-over-data'
import { LoanerNoDeductibleWarning, useSignAfterHandOver } from './loaner-hand-over-terms'

/** Hand-over protocol of a reserved booking: odometer, fuel, licence check and damage notes. */
export function LoanerHandOverDialog({ booking, onClose }: { booking: { id: string; loanerVehicleId: string; plannedFrom: string; plannedTo: string } | null; onClose: () => void }) {
  return booking ? <LoanerHandOverFlow booking={booking} onClose={onClose} /> : null
}

/** The protocol form; with approved loan conditions "sign now" follows the save. */
function LoanerHandOverFlow({
  booking,
  onClose,
}: {
  booking: { id: string; loanerVehicleId: string; plannedFrom: string; plannedTo: string }
  onClose: () => void
}) {
  const signNow = useSignAfterHandOver(booking.id, onClose)
  if (signNow.signing) {
    return <LoanerSignDialog bookingId={booking.id} phase='HANDOVER' signerName='' onClose={onClose} />
  }
  return <LoanerHandOverDialogContent booking={booking} onClose={onClose} onSaved={signNow.finish} />
}

function LoanerHandOverDialogContent({
  booking,
  onClose,
  onSaved,
}: {
  booking: { id: string; loanerVehicleId: string; plannedFrom: string; plannedTo: string }
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = useTranslation('workshop')
  const handOver = useHandOverLoanerBooking()
  const odometer = useLoanerHandOverOdometer(booking)
  const [fuel, setFuel] = useState('')
  const [damageNotes, setDamageNotes] = useState('')
  const earlyHandover = useLoanerEarlyHandover(booking)
  const time = useLoanerActualTime()
  const newEnd = useLoanerHandOverEnd(booking, time.iso)
  const drivers = useLoanerDrivers(time.iso)
  const [earlyError, setEarlyError] = useState(false)
  const [errors, setErrors] = useState<LoanerProtocolErrors>({})
  const clearError = (field: keyof LoanerProtocolErrors) => setErrors((prev) => ({ ...prev, [field]: undefined }))
  const damage = useLoanerHandoverDamage(booking.loanerVehicleId)

  const odometerField = {
    ...odometer,
    setValue: (next: string) => {
      clearError('odometer')
      odometer.setValue(next)
    },
    setJumpConfirmed: (confirmed: boolean) => {
      clearError('odometer')
      odometer.setJumpConfirmed(confirmed)
    },
  }

  const dirty = [
    isOdometerTouched(odometer.value, odometer.last?.odometer),
    fuel,
    damageNotes,
    odometer.jumpConfirmed,
    earlyHandover.confirmed,
    damage.dirty,
    time.dirty,
    newEnd.dirty,
    drivers.dirty,
  ].some(Boolean)
  const discard = useLoanerDiscardGuard(dirty, onClose)
  const photoReason = usePhotoPendingReason(damage.capture.photoPending)
  const sticker = useLoanerHandOverPickerl(booking.id, time.iso, photoReason)
  const blockedReason = drivers.blockedReason(sticker.blockedReason)

  async function save() {
    const next = validateLoanerProtocol({
      odometer: odometer.value,
      lastOdometer: odometer.last?.odometer,
      jumpConfirmed: odometer.jumpConfirmed,
      fuel,
      licenceChecked: drivers.licenceChecked,
    })
    setErrors(next)
    const damageOk = damage.validate()
    const earlyUnconfirmed = earlyHandover.early && !earlyHandover.confirmed
    setEarlyError(earlyUnconfirmed)
    const fieldsOk = [!hasLoanerProtocolErrors(next), drivers.validate(), damageOk, !earlyUnconfirmed, time.validate(), newEnd.validate()].every(Boolean)
    const newDamages = damage.capture.collect({ focus: fieldsOk })
    if (!fieldsOk || !newDamages) return
    try {
      await handOver.mutateAsync({
        id: booking.id,
        data: buildLoanerHandOverData({
          time,
          odometer,
          fuel,
          licenceChecked: drivers.licenceChecked,
          drivers: loanerDriversPayload(drivers.form),
          early: earlyHandover.early,
          damageNotes,
          newEnd: newEnd.payload(),
          newDamages: toDamagePayload(newDamages),
        }),
      })
      toast.success(t('loaner.toast.handOverSuccess'))
      onSaved()
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.toast.handOverFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && discard.requestClose()}>
      <DialogContent className='max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('loaner.handOverTitle')}</DialogTitle>
        </DialogHeader>
        <div className='space-y-4'>
          <LoanerHandOverPickerlHint sticker={sticker} />
          <LoanerEarlyHandoverConfirm earlyHandover={earlyHandover} error={earlyError && !earlyHandover.confirmed} />
          <LoanerTimeField id='handover-time' label={t('loaner.time.handedOver')} time={time} />
          <LoanerHandOverEndField end={newEnd} />
          <LoanerHandOverOdometerField odometer={odometerField} error={errors.odometer} />
          <LoanerFuelField
            id='handover-fuel'
            value={fuel}
            error={errors.fuel}
            onChange={(next) => {
              clearError('fuel')
              setFuel(next)
            }}
          />
          <LoanerDriverSection drivers={drivers} />
          <LoanerLicenceField
            checked={drivers.licenceChecked}
            label={t('loaner.licenceChecked')}
            error={errors.licence}
            onChange={(next) => {
              clearError('licence')
              drivers.setLicenceChecked(next)
            }}
          />
          <LoanerNoDeductibleWarning bookingId={booking.id} />
          <LoanerDamageSection
            vehicleId={booking.loanerVehicleId}
            capture={damage.capture}
            confirm={damage.confirm}
            newTitleKey='loaner.damage.newAtHandover'
          />
          <div className='space-y-2'>
            <Label htmlFor='handover-damage'>{t('loaner.damageOut')}</Label>
            <Textarea
              id='handover-damage'
              className='flex min-h-[100px] w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
              value={damageNotes}
              onChange={(event) => setDamageNotes(event.target.value)}
            />
          </div>
        </div>
        <DialogFooter className='gap-2 sm:gap-0'>
          <Button variant='outline' onClick={discard.requestClose}>
            {t('actions.cancel')}
          </Button>
          <div className='flex flex-col gap-1 sm:items-end'>
            <Button
              className='h-11 px-6 text-base'
              onClick={save}
              disabled={[handOver.isPending, blockedReason].some(Boolean)}
              aria-describedby={disabledReasonDescribedBy('handover-save-reason', blockedReason)}
            >
              {t('loaner.saveHandOver')}
            </Button>
            <DisabledReason id='handover-save-reason' reason={blockedReason} />
          </div>
        </DialogFooter>
        <LoanerDiscardPrompt guard={discard} />
      </DialogContent>
    </Dialog>
  )
}
