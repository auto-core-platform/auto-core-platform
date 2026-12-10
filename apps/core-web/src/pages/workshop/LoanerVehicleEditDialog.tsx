import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateLoanerVehicle, type LoanerVehicle } from '@/api/loaner-vehicles'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { centsToEuroInput, parseEuroToCents } from './loaner-return-cost'

type Props = { vehicle: LoanerVehicle | null; onClose: () => void }

/** Name, daily rate and insurance note of one loaner vehicle (PATCH with the changed fields). */
export function LoanerVehicleEditDialog({ vehicle, onClose }: Props) {
  const { t } = useTranslation('workshop')
  const update = useUpdateLoanerVehicle()
  const [name, setName] = useState('')
  const [rate, setRate] = useState('')
  const [insurance, setInsurance] = useState('')

  // Fill the fields once per opened vehicle; a background refetch of the same vehicle must not overwrite typing.
  const [loadedId, setLoadedId] = useState<string | null>(null)
  if ((vehicle?.id ?? null) !== loadedId) {
    setLoadedId(vehicle?.id ?? null)
    if (vehicle) {
      setName(vehicle.displayName)
      setRate(vehicle.dailyRateCents == null ? '' : centsToEuroInput(vehicle.dailyRateCents))
      setInsurance(vehicle.insuranceNote ?? '')
    }
  }

  async function save() {
    if (!vehicle) return
    const trimmedRate = rate.trim()
    const cents = trimmedRate ? parseEuroToCents(trimmedRate) : null
    if (!name.trim()) {
      toast.error(t('loaner.toast.nameRequired'))
      return
    }
    if (trimmedRate && cents == null) {
      toast.error(t('loaner.toast.rateInvalid'))
      return
    }
    try {
      await update.mutateAsync({
        id: vehicle.id,
        data: { displayName: name.trim(), dailyRateCents: cents, insuranceNote: insurance.trim() || null },
      })
      toast.success(t('loaner.toast.vehicleSaved'))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.toast.saveFailed')))
    }
  }

  return (
    <Dialog open={Boolean(vehicle)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('loaner.manage.editTitle')}</DialogTitle>
        </DialogHeader>
        <div className='space-y-4'>
          <div className='space-y-2'>
            <Label htmlFor='loaner-edit-name'>{t('loaner.manage.name')}</Label>
            <Input id='loaner-edit-name' className='h-11' value={name} onChange={(event) => setName(event.target.value)} />
          </div>
          <div className='space-y-2'>
            <Label htmlFor='loaner-edit-rate'>{t('loaner.cost.dailyRate')}</Label>
            <Input
              id='loaner-edit-rate'
              className='h-11'
              inputMode='decimal'
              value={rate}
              placeholder={t('loaner.cost.noRate')}
              onChange={(event) => setRate(event.target.value)}
            />
          </div>
          <div className='space-y-2'>
            <Label htmlFor='loaner-edit-insurance'>{t('loaner.manage.insuranceNote')}</Label>
            <Input
              id='loaner-edit-insurance'
              className='h-11'
              value={insurance}
              onChange={(event) => setInsurance(event.target.value)}
            />
          </div>
        </div>
        <DialogFooter className='gap-2 sm:gap-0'>
          <Button variant='outline' className='h-11' onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button className='h-11' onClick={save} disabled={update.isPending}>
            {t('actions.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
