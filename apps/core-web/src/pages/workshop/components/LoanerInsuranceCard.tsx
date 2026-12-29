import { useTranslation } from 'react-i18next'

import type { LoanerVehicleListResponse } from '@/api/loaner-vehicles'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { LoanerDueHints } from '../LoanerDueHints'
import { insuranceState, loanerDay } from '../loaner-due-dates'
import { fleetVehicleLabel } from '../loaner-fleet-rows'

/** Reminder: active loaner vehicles whose insurance has ended or ends soon. */
export function LoanerInsuranceCard({ fleet }: { fleet: LoanerVehicleListResponse | undefined }) {
  const { t } = useTranslation('workshop')
  const today = loanerDay(new Date())
  const due = (fleet?.data ?? []).filter((vehicle) => vehicle.active && insuranceState(vehicle.insuranceValidUntil, today))
  if (due.length === 0) return null

  return (
    <Card data-testid='loaner-insurance-card'>
      <CardHeader>
        <CardTitle>{t('loaner.insurance.reminderTitle')}</CardTitle>
      </CardHeader>
      <CardContent className='space-y-2'>
        {due.map((vehicle) => (
          <div key={vehicle.id} className='flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-base md:text-sm'>
            <span className='font-medium'>{fleetVehicleLabel(vehicle)}</span>
            <LoanerDueHints pickerl={null} insuranceValidUntil={vehicle.insuranceValidUntil} />
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
