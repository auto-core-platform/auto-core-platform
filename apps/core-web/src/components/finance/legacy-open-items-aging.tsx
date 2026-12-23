import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { LegacyOpenItemList } from '@/api/useLegacyOpenItems'
import type { LegacyOpenItemAgeBucket } from '@/lib/legacy-open-items-view'
import { formatCurrency } from '@/lib/utils'

/**
 * Overdue sum split by age; a click filters the list to that group, a second click removes the filter.
 * Stays up when the chosen group is empty; hidden while loading and after a failed load.
 */
export function LegacyOpenItemAging({
  list,
  active,
  onChange,
}: {
  list: { data: LegacyOpenItemList | undefined; isError: boolean }
  active: LegacyOpenItemAgeBucket | undefined
  onChange: (bucket: LegacyOpenItemAgeBucket | undefined) => void
}) {
  const { t } = useTranslation('finance')
  if (list.isError || !list.data) return null
  const { aging } = list.data
  return (
    <section aria-label={t('legacyOpenItems.aging.region')} className='space-y-2' data-testid='legacy-open-items-aging'>
      <p className='text-sm font-medium' data-testid='legacy-open-items-overdue-total'>
        {t('legacyOpenItems.aging.overdueTotal', { amount: formatCurrency(aging.overdue_amount, 'EUR') })}
      </p>
      <ul className='grid grid-cols-2 gap-2 sm:grid-cols-4'>
        {aging.buckets.map(({ bucket, remaining_amount }) => (
          <li key={bucket}>
            <Button
              variant={active === bucket ? 'default' : 'outline'}
              aria-pressed={active === bucket}
              data-testid={`legacy-open-items-age-${bucket}`}
              data-action-exempt='ui-state'
              className='h-auto min-h-11 w-full flex-col items-start gap-0.5 px-3 py-2 text-left'
              onClick={() => onChange(active === bucket ? undefined : bucket)}
            >
              <span className='text-xs font-normal'>{t(`receivables.buckets.${bucket}`)}</span>
              <span className='text-base font-semibold tabular-nums'>{formatCurrency(remaining_amount, 'EUR')}</span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
