import { TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatDateShort } from '@/lib/format'
import { daysUntil, viennaToday } from '@/lib/remaining-days'
import { cn } from '@/lib/utils'

/** From this age on the snapshot is highlighted as a warning. */
const STALE_AFTER_DAYS = 30

/** Snapshot date and age of the legacy balances, with the note that later payments are missing. */
export function LegacyOpenItemsStand({ asOf }: { asOf: string }) {
  const { t } = useTranslation('finance')
  const days = Math.max(0, daysUntil(viennaToday(), asOf))
  const stale = days >= STALE_AFTER_DAYS
  const age = days === 0 ? t('legacyOpenItems.asOfToday') : t('legacyOpenItems.asOfAge', { count: days })
  return (
    <div
      className={cn('mt-1 flex w-fit max-w-full items-start gap-2', stale && 'rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-warning')}
      data-testid='legacy-open-items-stand'
      data-stale={stale}
    >
      {stale ? <TriangleAlert className='mt-0.5 h-4 w-4 shrink-0' aria-hidden='true' /> : null}
      <p>
        <span className={cn(stale && 'font-semibold')}>{`${t('legacyOpenItems.asOf', { date: formatDateShort(asOf) })}, ${age}`}</span>
        {'. '}
        <span>{t('legacyOpenItems.asOfNote')}</span>
      </p>
    </div>
  )
}
