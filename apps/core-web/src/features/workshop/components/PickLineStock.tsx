import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/status/StatusBadge'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { WorkshopPickAvailabilityLine } from '@/api/workshop'
import { formatPickLocation, getPickLineReason, sortLinesByLocation } from '@/features/workshop/pick-availability'

/** Source bin, reserved/available quantity and the reason a line cannot be picked in full. */
export function PickLineStock({ entry }: { entry: WorkshopPickAvailabilityLine | undefined }) {
  const { t } = useTranslation('workshop')
  if (!entry) return null
  const location = formatPickLocation(entry.location)
  const reason = getPickLineReason(entry)
  return (
    <div className='mt-1 space-y-1 text-xs' data-testid='pick-line-stock'>
      <div className='text-muted-foreground' data-testid='pick-line-location'>
        {location ?? t('pick.drawer.locationNone')}
      </div>
      <div className='text-muted-foreground tabular-nums'>
        {t('pick.drawer.reserved')}: {entry.reserved} · {t('pick.drawer.available')}: {entry.available}
      </div>
      {reason ? (
        <div data-testid='pick-line-blocked'>
          <StatusBadge
            status='OUT_OF_STOCK'
            label={`${t('pick.drawer.shortage', { qty: entry.shortage })} · ${t(`pick.drawer.reason.${reason}`)}`}
            className='whitespace-normal text-left'
          />
        </div>
      ) : null}
    </div>
  )
}

/** Walking-order toggle: lines sorted by source bin while active. */
export function usePickLineOrder<T extends { workshopTaskLineItemId: string }>(
  lines: readonly T[],
  availability: ReadonlyMap<string, WorkshopPickAvailabilityLine>,
) {
  const [sortByLocation, setSortByLocation] = useState(false)
  const displayedLines = useMemo(
    () => (sortByLocation ? sortLinesByLocation(lines, availability) : [...lines]),
    [sortByLocation, lines, availability],
  )
  return { displayedLines, sortByLocation, toggleSort: () => setSortByLocation((current) => !current) }
}

export function PickSortToggle({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  const { t } = useTranslation('workshop')
  return (
    <button
      type='button'
      className={cn(
        buttonVariants({ variant: active ? 'secondary' : 'ghost', size: 'sm' }),
        'max-md:min-h-11',
      )}
      aria-pressed={active}
      onClick={onToggle}
    >
      {t('pick.drawer.sortByLocation')}
    </button>
  )
}
