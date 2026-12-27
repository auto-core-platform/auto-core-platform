import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { VehicleMileageReading } from '@/api/vehicle-mileage'
import { formatDate, formatNumber } from '@/lib/format'

/** "Order WO-2026-0071", "Typed in the file", ... */
function sourceLabel(t: TFunction<'vehicles'>, reading: VehicleMileageReading) {
  if (reading.source === 'ORDER') return t('detail.mileage.sourceOrder', { number: reading.orderNumber ?? '' })
  if (reading.source === 'LOANER') return t('detail.mileage.sourceLoaner')
  if (reading.source === 'MANUAL') return t('detail.mileage.sourceManual')
  return t('detail.mileage.sourceVehicle')
}

export function VehicleMileageLine({ reading }: { reading: VehicleMileageReading }) {
  const { t } = useTranslation('vehicles')
  const origin = sourceLabel(t, reading)
  return (
    <>
      <span className='font-medium'>{t('detail.mileage.km', { km: formatNumber(reading.mileage) })}</span>
      <span className='block text-xs text-muted-foreground'>
        {reading.recordedAt
          ? t('detail.mileage.asOf', { date: formatDate(reading.recordedAt), source: origin })
          : origin}
      </span>
    </>
  )
}

/** Current mileage with date and origin, for the vehicle file and the quick view. */
export function VehicleMileageSummary({ reading }: { reading: VehicleMileageReading | null | undefined }) {
  const { t } = useTranslation('vehicles')
  // Undefined: a cached vehicle without the detail-only field, until the refetch brings it.
  if (reading === undefined) return <span className='text-muted-foreground'>{t('detail.mileage.loading')}</span>
  if (!reading) return <span className='text-muted-foreground'>{t('detail.mileage.none')}</span>
  return <VehicleMileageLine reading={reading} />
}
