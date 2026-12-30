import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'
import type { PlannerSearchHit } from '@/api/workshop'
import { formatLocalDate } from '@/features/workshop/planner/planner-time'
import { plannerSearchHitTime } from '@/features/workshop/planner/planner-booking-search'

type PlannerSearchHitsProps = {
  hits: PlannerSearchHit[]
  hasMore: boolean
  timezone: string
  onJump: (hit: PlannerSearchHit) => void
  /** Called after any hit was chosen, to close the list. */
  onChosen: () => void
}

const ROW_CLASS = 'block min-h-11 px-3 py-2 text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none'

/** AUT-4142: appointments outside the shown range; a card on the planner is jumped to, anything else opens its order. */
export function PlannerSearchHits({ hits, hasMore, timezone, onJump, onChosen }: PlannerSearchHitsProps) {
  const { t, i18n } = useTranslation('workshop')
  const { search } = useLocation()

  const dayLink = (hit: PlannerSearchHit) => {
    const params = new URLSearchParams(search)
    params.set('date', formatLocalDate(new Date(hit.scheduledStartAt), timezone))
    return { search: `?${params.toString()}` }
  }

  return (
    <div
      data-testid="planner-booking-search-hits"
      className="absolute top-full left-0 z-[60] mt-1 max-h-80 w-80 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-md border border-border bg-popover text-popover-foreground shadow-md"
    >
      <p className="px-3 pt-2 text-xs font-medium text-muted-foreground">{t('planner.search.outside')}</p>
      <ul className="divide-y divide-border">
        {hits.map((hit) => (
          <li key={hit.orderId}>
            <Link
              to={hit.onPlanner ? dayLink(hit) : `/workshop/orders/${hit.orderId}`}
              replace={hit.onPlanner}
              className={ROW_CLASS}
              onClick={() => {
                if (hit.onPlanner) onJump(hit)
                onChosen()
              }}
            >
              <span className="block font-medium">
                {[plannerSearchHitTime(hit.scheduledStartAt, timezone, i18n.language), hit.customerName, hit.plate]
                  .filter(Boolean)
                  .join(', ')}
              </span>
              <span className="block text-xs text-muted-foreground">
                {[hit.vehicleName, hit.reportedIssue, hit.onPlanner ? null : t('planner.search.opensOrder')]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {hasMore && <p className="px-3 py-2 text-xs text-muted-foreground">{t('planner.search.more')}</p>}
    </div>
  )
}
