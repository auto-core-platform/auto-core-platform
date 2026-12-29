import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateLoanerVehicle, type LoanerVehicle } from '@/api/loaner-vehicles'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { loanerLimitIssues, loanerLimitMessage } from './loaner-limit-issues'
import { LoanerPrepareField } from './LoanerPrepareField'
import { buildLoanerVehicleEdit, loanerVehicleEditFields } from './loaner-vehicle-edit'

type Props = { vehicle: LoanerVehicle | null; onClose: () => void }

/** Name, daily rate and insurance note of one loaner vehicle (PATCH with the changed fields). */
export function LoanerVehicleEditDialog({ vehicle, onClose }: Props) {
  const { t } = useTranslation('workshop')
  const update = useUpdateLoanerVehicle()
  const [name, setName] = useState('')
  const [rate, setRate] = useState('')
  const [insurance, setInsurance] = useState('')
  const [insuranceValidUntil, setInsuranceValidUntil] = useState('')
  const [prepare, setPrepare] = useState(false)
  const [rateError, setRateError] = useState<string | undefined>()

  // Fill the fields once per opened vehicle; a background refetch of the same vehicle must not overwrite typing.
  const [loadedId, setLoadedId] = useState<string | null>(null)
  if ((vehicle?.id ?? null) !== loadedId) {
    setLoadedId(vehicle?.id ?? null)
    if (vehicle) {
      const fields = loanerVehicleEditFields(vehicle)
      setName(fields.name)
      setRate(fields.rate)
      setInsurance(fields.insurance)
      setInsuranceValidUntil(fields.insuranceValidUntil)
      setPrepare(fields.prepare)
    }
  }

  async function save() {
    if (!vehicle) return
    setRateError(undefined)
    const edit = buildLoanerVehicleEdit({ name, rate, insurance, insuranceValidUntil, prepare })
    if (!edit.ok) {
      toast.error(t(`loaner.toast.${edit.error}`))
      return
    }
    try {
      await update.mutateAsync({ id: vehicle.id, data: edit.data })
      toast.success(t('loaner.toast.vehicleSaved'))
      onClose()
    } catch (error) {
      const code = loanerLimitIssues(error).dailyRateCents
      if (code) {
        setRateError(loanerLimitMessage(code))
        return
      }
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
              aria-invalid={Boolean(rateError)}
              aria-describedby={rateError ? 'loaner-edit-rate-error' : undefined}
              onChange={(event) => {
                setRate(event.target.value)
                setRateError(undefined)
              }}
            />
            {rateError ? (
              <p id='loaner-edit-rate-error' role='alert' className='text-sm text-destructive'>
                {rateError}
              </p>
            ) : null}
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
          <div className='space-y-2'>
            <Label htmlFor='loaner-edit-insurance-until'>{t('loaner.manage.insuranceValidUntil')}</Label>
            <Input
              id='loaner-edit-insurance-until'
              type='date'
              className='h-11'
              value={insuranceValidUntil}
              onChange={(event) => setInsuranceValidUntil(event.target.value)}
            />
          </div>
          <LoanerPrepareField checked={prepare} onChange={setPrepare} />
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
