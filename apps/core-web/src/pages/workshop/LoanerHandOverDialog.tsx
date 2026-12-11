import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useHandOverLoanerBooking } from '@/api/loaner-vehicles'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { LoanerLicenceField, LoanerNumberField } from './LoanerProtocolFields'
import { hasLoanerProtocolErrors, validateLoanerProtocol, type LoanerProtocolErrors } from './loaner-protocol-validation'

/** Hand-over protocol of a reserved booking: odometer, fuel, licence check and damage notes. */
export function LoanerHandOverDialog({ booking, onClose }: { booking: { id: string } | null; onClose: () => void }) {
  return booking ? <LoanerHandOverDialogContent bookingId={booking.id} onClose={onClose} /> : null
}

function LoanerHandOverDialogContent({ bookingId, onClose }: { bookingId: string; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const handOver = useHandOverLoanerBooking()
  const [odometer, setOdometer] = useState('')
  const [fuel, setFuel] = useState('')
  const [licenceChecked, setLicenceChecked] = useState(false)
  const [damageNotes, setDamageNotes] = useState('')
  const [errors, setErrors] = useState<LoanerProtocolErrors>({})

  async function save() {
    const next = validateLoanerProtocol({ odometer, fuel, licenceChecked })
    setErrors(next)
    if (hasLoanerProtocolErrors(next)) return
    try {
      await handOver.mutateAsync({
        id: bookingId,
        data: {
          odometerOut: Number(odometer),
          fuelOut: Number(fuel),
          driverLicenceChecked: licenceChecked,
          damageNotesOut: damageNotes.trim() || undefined,
        },
      })
      toast.success(t('loaner.toast.handOverSuccess'))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.toast.handOverFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('loaner.handOverTitle')}</DialogTitle>
        </DialogHeader>
        <div className='space-y-4'>
          <LoanerNumberField
            id='handover-odometer'
            label={t('loaner.odometer')}
            value={odometer}
            error={errors.odometer}
            onChange={setOdometer}
          />
          <LoanerNumberField id='handover-fuel' label={t('loaner.fuel')} value={fuel} error={errors.fuel} onChange={setFuel} />
          <LoanerLicenceField
            checked={licenceChecked}
            label={t('loaner.licenceChecked')}
            error={errors.licence}
            onChange={setLicenceChecked}
          />
          <div className='space-y-2'>
            <Label htmlFor='handover-damage'>{t('loaner.damageOut')}</Label>
            <textarea
              id='handover-damage'
              className='flex min-h-[100px] w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
              value={damageNotes}
              onChange={(event) => setDamageNotes(event.target.value)}
            />
          </div>
        </div>
        <DialogFooter className='gap-2 sm:gap-0'>
          <Button variant='outline' onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button className='h-11 px-6 text-base' onClick={save} disabled={handOver.isPending}>
            {t('loaner.saveHandOver')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
