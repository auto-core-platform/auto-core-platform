import { TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/status/StatusBadge'
import { formatDateShort } from '@/lib/format'
import { daysUntil, viennaToday } from '@/lib/remaining-days'

/** From this age on the snapshot is highlighted as a warning. */
const STALE_AFTER_DAYS = 30

const snapshotAgeDays = (asOf: string) => Math.max(0, daysUntil(viennaToday(), asOf))

/** Snapshot date and age of one balance; highlighted as a warning once stale. */
export function LegacyOpenItemsStandDate({ asOf }: { asOf: string }) {
  const { t } = useTranslation('finance')
  const days = snapshotAgeDays(asOf)
  const age = days === 0 ? t('legacyOpenItems.asOfToday') : t('legacyOpenItems.asOfAge', { count: days })
  const stand = `${t('legacyOpenItems.asOf', { date: formatDateShort(asOf) })}, ${age}`
  if (days < STALE_AFTER_DAYS) return <p>{stand}</p>
  return (
    <div className='flex items-center gap-2'>
      <TriangleAlert className='h-4 w-4 shrink-0 text-warning' aria-hidden='true' />
      <StatusBadge status='PENDING' label={stand} className='text-sm font-semibold leading-snug' />
    </div>
  )
}

/** Snapshot date and age of the legacy balances, with the note that later payments are missing. */
export function LegacyOpenItemsStand({ asOf }: { asOf: string }) {
  const { t } = useTranslation('finance')
  const stale = snapshotAgeDays(asOf) >= STALE_AFTER_DAYS
  return (
    <div className='mt-1 space-y-1' data-testid='legacy-open-items-stand' data-stale={stale}>
      <LegacyOpenItemsStandDate asOf={asOf} />
      <p>{t('legacyOpenItems.asOfNote')}</p>
    </div>
  )
}
