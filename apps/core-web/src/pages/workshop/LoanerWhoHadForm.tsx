import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { LoanerVehicle } from '@/api/loaner-vehicles'
import { Button } from '@/components/ui/button'
import { DateField, guardDateSubmit } from '@/components/ui/date-field'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TimeField } from '@/components/ui/time-field'
import { whoHadInstant, whoHadIssue } from './loaner-who-had'

export type LoanerWhoHadQuery = { vehicleId: string; date: string; time: string }

function vehicleOptionLabel(vehicle: LoanerVehicle) {
  return [vehicle.vehicle?.plate, vehicle.displayName].filter(Boolean).join(' · ')
}

export function LoanerWhoHadForm({
  fleet,
  initial,
  onSearch,
}: {
  fleet: LoanerVehicle[]
  initial: LoanerWhoHadQuery
  onSearch: (query: LoanerWhoHadQuery) => void
}) {
  const { t } = useTranslation('workshop')
  const [query, setQuery] = useState(initial)
  // A car from a link or another site is not in the list, so it counts as not chosen.
  const chosenId = fleet.find((vehicle) => vehicle.id === query.vehicleId)?.id ?? ''
  const issue = whoHadIssue(chosenId, whoHadInstant(query.date, query.time))
  const reason = issue ? t(`loaner.whoHad.reason.${issue}`) : null
  const reasonId = 'loaner-who-had-reason'

  return (
    <form
      noValidate
      onSubmit={guardDateSubmit(() => {
        if (!issue) onSearch(query)
      })}
      className='grid gap-4 sm:grid-cols-3 print:hidden'
    >
      <div className='space-y-2'>
        <Label htmlFor='who-had-vehicle' className={REQUIRED_LABEL_CLASS}>
          {t('loaner.whoHad.vehicle')}
        </Label>
        <Select value={query.vehicleId} onValueChange={(vehicleId) => setQuery({ ...query, vehicleId })}>
          <SelectTrigger id='who-had-vehicle' aria-required className='min-h-11 w-full'>
            <SelectValue placeholder={t('loaner.whoHad.vehiclePlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            {fleet.map((vehicle) => (
              <SelectItem key={vehicle.id} value={vehicle.id} className='min-h-11'>
                {vehicleOptionLabel(vehicle)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className='space-y-2'>
        <Label htmlFor='who-had-date' className={REQUIRED_LABEL_CLASS}>
          {t('loaner.whoHad.date')}
        </Label>
        <DateField id='who-had-date' required value={query.date} onChange={(date) => setQuery({ ...query, date })} />
      </div>
      <div className='space-y-2'>
        <Label htmlFor='who-had-time' className={REQUIRED_LABEL_CLASS}>
          {t('loaner.whoHad.time')}
        </Label>
        <TimeField id='who-had-time' required value={query.time} onChange={(time) => setQuery({ ...query, time })} />
      </div>
      <div className='space-y-1 sm:col-span-3'>
        <Button
          type='submit'
          className='min-h-11 w-full sm:w-auto'
          disabled={Boolean(issue)}
          aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
        >
          {t('loaner.whoHad.search')}
        </Button>
        <DisabledReason id={reasonId} reason={reason} />
      </div>
    </form>
  )
}
