import { useTranslation } from 'react-i18next'
import { useWorkshopFreeSlotPages, type FreeSlotSearch } from '@/api/workshop-free-slots'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { FreeSlotLink, LongWorkNotice } from './FreeSlotResultParts'

export function FreeSlotResults({ search, stale }: { search: FreeSlotSearch; stale: boolean }) {
  const { t } = useTranslation('workshop')
  const { data, isError, hasNextPage, isFetchingNextPage, fetchNextPage } =
    useWorkshopFreeSlotPages(search)
  const error = isError ? (
    <p role="alert" className="text-sm text-destructive">
      {t('capacity.slots.error')}
    </p>
  ) : null

  if (!data) return error ?? <Skeleton className="h-24 w-full rounded-md" />

  const { timezone, durationMinutes, workdayMinutes } = data.pages[0]
  const slots = data.pages.flatMap((page) => page.slots)
  const longerThanDay = workdayMinutes > 0 && durationMinutes > workdayMinutes
  const notice = longerThanDay ? (
    <LongWorkNotice workdayMinutes={workdayMinutes} bayId={search.bayId} offerPlanning={slots.length === 0 && !stale} />
  ) : null
  if (slots.length === 0) {
    return notice ?? <p className="text-sm text-muted-foreground">{t('capacity.slots.empty')}</p>
  }
  return (
    <div className="space-y-2">
      {notice}
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5" data-testid="free-slot-results" aria-busy={stale}>
        {slots.map((slot) => (
          <FreeSlotLink key={`${slot.bayId}-${slot.startAt}`} slot={slot} timezone={timezone} stale={stale} />
        ))}
      </ul>
      {error}
      {hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          className="max-md:min-h-11"
          data-action-exempt="ui-state"
          disabled={stale || isFetchingNextPage}
          onClick={() => void fetchNextPage()}
        >
          {t('capacity.slots.more')}
        </Button>
      ) : null}
    </div>
  )
}
