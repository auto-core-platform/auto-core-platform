import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateLoanerVehicle, type LoanerVehicle } from '@/api/loaner-vehicles'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { getErrorMessage } from '@/lib/error-utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { centsToEuroInput, parseEuroToCents } from './loaner-return-cost'

export function LoanerDailyRateField({ vehicle }: { vehicle: LoanerVehicle }) {
  const { t } = useTranslation('workshop')
  const update = useUpdateLoanerVehicle()
  const canUpdate = can(useAccess(), 'loaner.vehicle.update')
  const current = vehicle.dailyRateCents == null ? '' : centsToEuroInput(vehicle.dailyRateCents)
  const [value, setValue] = useState(current)
  const [invalid, setInvalid] = useState(false)

  useEffect(() => {
    setValue(current)
    setInvalid(false)
  }, [current, vehicle.id])

  async function save(event: FormEvent) {
    event.preventDefault()
    const trimmed = value.trim()
    const cents = trimmed ? parseEuroToCents(trimmed) : null
    setInvalid(Boolean(trimmed) && cents == null)
    if (trimmed && cents == null) return
    try {
      await update.mutateAsync({ id: vehicle.id, data: { dailyRateCents: cents } })
      toast.success(t('loaner.toast.rateSaved'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.toast.saveFailed')))
    }
  }

  if (!canUpdate) return null

  return (
    <form className='flex flex-wrap items-end gap-2' onSubmit={save}>
      <div className='space-y-1'>
        <Label htmlFor='loaner-daily-rate'>{t('loaner.cost.dailyRate')}</Label>
        <Input
          id='loaner-daily-rate'
          inputMode='decimal'
          className='h-11 w-32'
          value={value}
          placeholder={t('loaner.cost.noRate')}
          aria-invalid={invalid}
          aria-describedby={invalid ? 'loaner-daily-rate-error' : undefined}
          onChange={(event) => {
            setValue(event.target.value)
            setInvalid(false)
          }}
        />
        {invalid ? (
          <p id='loaner-daily-rate-error' role='alert' className='text-sm text-destructive'>
            {t('loaner.toast.rateInvalid')}
          </p>
        ) : null}
      </div>
      <Button type='submit' variant='outline' className='h-11' disabled={update.isPending || value === current}>
        {t('actions.save')}
      </Button>
    </form>
  )
}
