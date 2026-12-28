import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useWorkshopFreeSlotPages, type FreeSlotSearch } from '@/api/workshop-free-slots'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { buildSlotCreateHref, formatSlotParts } from '@/features/workshop/planner/free-slots'

export function FreeSlotResults({ search }: { search: FreeSlotSearch }) {
  const { t } = useTranslation('workshop')
  const { data, isError, hasNextPage, isFetchingNextPage, fetchNextPage } =
    useWorkshopFreeSlotPages(search)
  const error = isError ? (
    <p role="alert" className="text-sm text-destructive">
      {t('capacity.slots.error')}
    </p>
  ) : null

  if (!data) return error ?? <Skeleton className="h-24 w-full rounded-md" />

  const { timezone } = data.pages[0]
  const slots = data.pages.flatMap((page) => page.slots)
  if (slots.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('capacity.slots.empty')}</p>
  }
  return (
    <div className="space-y-2">
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5" data-testid="free-slot-results">
        {slots.map((slot) => {
          const parts = formatSlotParts(slot, timezone)
          return (
            <li key={`${slot.bayId}-${slot.startAt}`}>
              <Link
                to={buildSlotCreateHref(slot, timezone)}
                className="flex min-h-11 flex-col justify-center rounded-md border px-3 py-2 text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <span className="font-medium">
                  {parts.day} · {parts.time}
                </span>
                <span className="text-muted-foreground">{slot.bayName}</span>
              </Link>
            </li>
          )
        })}
      </ul>
      {error}
      {hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          className="max-md:min-h-11"
          data-action-exempt="ui-state"
          disabled={isFetchingNextPage}
          onClick={() => void fetchNextPage()}
        >
          {t('capacity.slots.more')}
        </Button>
      ) : null}
    </div>
  )
}
