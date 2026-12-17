import { formatIsoDateOnly } from '@/lib/format/display'
import { useTranslation } from 'react-i18next'
import type { VehicleInspectionRecord } from '@/api/vehicle-inspection-records'
import { Skeleton } from '@/components/ui/skeleton'

/** Imported records are evidence: the record table offers no edit or delete for them. */
function PickerlSourceLabel({ source }: { source: string }) {
  const { t } = useTranslation('vehicles')
  if (source === 'EBV_IMPORTED') {
    return <div className='break-words text-muted-foreground'>{t('pickerlSection.sourceEbv')}</div>
  }
  if (source === 'LEGACY_IMPORT') {
    return <div className='break-words text-muted-foreground'>{t('pickerlSection.sourceLegacy')}</div>
  }
  // A manual entry is the default: it says nothing, so it is not shown.
  return null
}

/** Stacked entries instead of a table: the card is a third of the page wide, so a four-column table cut "Prüfstelle" off. */
export function PickerlRecordsTable({
  records,
  isLoading,
  dueMonth,
}: {
  records: VehicleInspectionRecord[]
  isLoading: boolean
  /** Due month already shown above ("MM/YYYY"): a sticker with the same month is not repeated. */
  dueMonth?: string | null
}) {
  const { t } = useTranslation('vehicles')
  if (isLoading) {
    return (
      <div className='space-y-2' data-testid='pickerl-records-loading'>
        <Skeleton className='h-4 w-full' />
        <Skeleton className='h-4 w-2/3' />
        <Skeleton className='h-4 w-full' />
      </div>
    )
  }
  return (
    <ul className='divide-y text-sm' data-testid='pickerl-records'>
      {records.map((record) => {
        const sticker = `${String(record.plaketten_valid_until_month).padStart(2, '0')}/${record.plaketten_valid_until_year}`
        return (
        <li key={record.id} className='space-y-0.5 py-2' data-testid='pickerl-record'>
          <div className='flex flex-wrap items-baseline justify-between gap-x-3'>
            <span className='font-medium'>{formatIsoDateOnly(String(record.inspected_on))}</span>
            {sticker !== dueMonth ? (
              <span>
                <span className='text-muted-foreground'>{t('pickerlSection.columns.sticker')}: </span>
                {sticker}
              </span>
            ) : null}
          </div>
          {record.station_name ? (
            <div className='break-words'>
              <span className='text-muted-foreground'>{t('pickerlSection.columns.station')}: </span>
              {record.station_name}
            </div>
          ) : null}
          <PickerlSourceLabel source={record.source} />
        </li>
        )
      })}
    </ul>
  )
}
