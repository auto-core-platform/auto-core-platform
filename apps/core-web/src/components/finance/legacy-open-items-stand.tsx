import { TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/status/StatusBadge'
import { formatDateShort } from '@/lib/format'
import { daysUntil, viennaToday } from '@/lib/remaining-days'

/** From this age on the snapshot is highlighted as a warning. */
const STALE_AFTER_DAYS = 30

/** Snapshot date and age of the legacy balances, with the note that later payments are missing. */
export function LegacyOpenItemsStand({ asOf }: { asOf: string }) {
  const { t } = useTranslation('finance')
  const days = Math.max(0, daysUntil(viennaToday(), asOf))
  const stale = days >= STALE_AFTER_DAYS
  const age = days === 0 ? t('legacyOpenItems.asOfToday') : t('legacyOpenItems.asOfAge', { count: days })
  const stand = `${t('legacyOpenItems.asOf', { date: formatDateShort(asOf) })}, ${age}`
  return (
    <div className='mt-1 space-y-1' data-testid='legacy-open-items-stand' data-stale={stale}>
      {stale ? (
        <div className='flex items-center gap-2'>
          <TriangleAlert className='h-4 w-4 shrink-0 text-warning' aria-hidden='true' />
          <StatusBadge status='PENDING' label={stand} className='text-sm font-semibold leading-snug' />
        </div>
      ) : (
        <p>{stand}</p>
      )}
      <p>{t('legacyOpenItems.asOfNote')}</p>
    </div>
  )
}
