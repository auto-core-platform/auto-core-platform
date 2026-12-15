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
import { loanerLimitIssues, loanerLimitMessage } from './loaner-limit-issues'

export function LoanerDailyRateField({ vehicle }: { vehicle: LoanerVehicle }) {
  const { t } = useTranslation('workshop')
  const update = useUpdateLoanerVehicle()
  const canUpdate = can(useAccess(), 'loaner.vehicle.update')
  const current = vehicle.dailyRateCents == null ? '' : centsToEuroInput(vehicle.dailyRateCents)
  const [value, setValue] = useState(current)
  const [limitCode, setLimitCode] = useState<string | undefined>()

  useEffect(() => setValue(current), [current, vehicle.id])

  async function save(event: FormEvent) {
    event.preventDefault()
    const trimmed = value.trim()
    const cents = trimmed ? parseEuroToCents(trimmed) : null
    if (trimmed && cents == null) {
      toast.error(t('loaner.toast.rateInvalid'))
      return
    }
    setLimitCode(undefined)
    try {
      await update.mutateAsync({ id: vehicle.id, data: { dailyRateCents: cents } })
      toast.success(t('loaner.toast.rateSaved'))
    } catch (error) {
      const code = loanerLimitIssues(error).dailyRateCents
      if (code) {
        setLimitCode(code)
        return
      }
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
          aria-invalid={Boolean(limitCode)}
          aria-describedby={limitCode ? 'loaner-daily-rate-error' : undefined}
          onChange={(event) => {
            setValue(event.target.value)
            setLimitCode(undefined)
          }}
        />
        {limitCode ? (
          <p id='loaner-daily-rate-error' role='alert' className='max-w-48 text-sm text-destructive'>
            {loanerLimitMessage(limitCode)}
          </p>
        ) : null}
      </div>
      <Button type='submit' variant='outline' className='h-11' disabled={update.isPending || value === current}>
        {t('actions.save')}
      </Button>
    </form>
  )
}
