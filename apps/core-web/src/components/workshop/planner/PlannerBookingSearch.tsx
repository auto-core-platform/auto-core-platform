import * as React from 'react'
import { Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import type { PlannerBookingSearchState } from '@/features/workshop/planner/usePlannerBookingSearch'
import { PlannerSearchHits } from './PlannerSearchHits'

interface PlannerBookingSearchProps {
  search: PlannerBookingSearchState
  timezone: string
}

function SearchStatus({ search }: { search: PlannerBookingSearchState }) {
  const { t } = useTranslation('workshop')
  if (!search.query.trim()) return null
  const count = search.matchCount + search.hits.length
  // "Kein Treffer" is only said once all appointments were searched.
  let text = t('planner.search.none')
  if (count) text = t('planner.search.count', { count })
  else if (search.pending) text = t('planner.search.searching')
  return (
    <span role="status" className="text-sm text-muted-foreground">
      <span data-testid="planner-booking-search-count" className="whitespace-nowrap">
        {search.failed && !count ? null : text}
      </span>
      {search.failed && <span className="block text-xs">{t('planner.search.failed')}</span>}
    </span>
  )
}

/** Closes the hit list on Escape and on a press or focus outside; typing or focusing the field opens it again. */
function useDismissable() {
  const ref = React.useRef<HTMLDivElement>(null)
  const [open, setOpen] = React.useState(false)
  React.useEffect(() => {
    if (!open) return
    const close = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('focusin', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('focusin', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return { ref, open, setOpen }
}

/**
 * Planner header search: customer, phone, plate, car, reason or order number. Matching cards get highlighted
 * (AUT-2082); appointments outside the shown range are listed under the field (AUT-4142).
 */
export function PlannerBookingSearch({ search, timezone }: PlannerBookingSearchProps) {
  const { t } = useTranslation('workshop')
  const { ref, open, setOpen } = useDismissable()
  const { scrollId } = search
  React.useEffect(() => {
    if (!scrollId) return
    document.querySelector(`[data-order-id="${scrollId}"]`)?.scrollIntoView?.({ block: 'center', inline: 'center' })
  }, [scrollId])

  return (
    <div className="flex items-center gap-2">
      <div ref={ref} className="relative">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          value={search.query}
          onChange={(event) => {
            search.setQuery(event.target.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          placeholder={t('planner.search.placeholder')}
          aria-label={t('planner.search.label')}
          data-testid="planner-booking-search"
          className="w-48 pl-9 md:w-56 max-md:min-h-11"
        />
        {open && search.hits.length > 0 && (
          <PlannerSearchHits
            hits={search.hits}
            hasMore={search.hasMore}
            timezone={timezone}
            onJump={search.jumpTo}
            onChosen={() => setOpen(false)}
          />
        )}
      </div>
      <SearchStatus search={search} />
    </div>
  )
}
