import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useWorkshopFreeSlotPages, type FreeSlotSearch } from '@/api/workshop-free-slots'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { buildSlotCreateHref, formatSlotParts } from '@/features/workshop/planner/free-slots'
import { cn } from '@/lib/utils'

const SLOT_CLASS = 'flex min-h-11 flex-col justify-center rounded-md border px-3 py-2 text-sm'

/** A slot of an outdated search is greyed out and no link, so it cannot book the old time. */
function SlotCard({ href, stale, children }: { href: string; stale: boolean; children: ReactNode }) {
  if (stale) {
    return (
      <div aria-disabled="true" className={cn(SLOT_CLASS, 'cursor-not-allowed opacity-50')}>
        {children}
      </div>
    )
  }
  return (
    <Link
      to={href}
      className={cn(SLOT_CLASS, 'hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring')}
    >
      {children}
    </Link>
  )
}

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

  const { timezone } = data.pages[0]
  const slots = data.pages.flatMap((page) => page.slots)
  if (slots.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('capacity.slots.empty')}</p>
  }
  return (
    <div className="space-y-2">
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5" data-testid="free-slot-results" aria-busy={stale}>
        {slots.map((slot) => {
          const parts = formatSlotParts(slot, timezone)
          return (
            <li key={`${slot.bayId}-${slot.startAt}`}>
              <SlotCard href={buildSlotCreateHref(slot, timezone)} stale={stale}>
                <span className="font-medium">
                  {parts.day} · {parts.time}
                </span>
                <span className="text-muted-foreground">{slot.bayName}</span>
              </SlotCard>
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
          disabled={stale || isFetchingNextPage}
          onClick={() => void fetchNextPage()}
        >
          {t('capacity.slots.more')}
        </Button>
      ) : null}
    </div>
  )
}
