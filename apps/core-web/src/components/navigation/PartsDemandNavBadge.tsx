import { useTranslation } from 'react-i18next'
import { useAuthSession } from '@/api/auth-session'
import { usePartsShortages } from '@/api/parts-requisitions'
import { useCounterDemand } from '@/api/counter-parts'
import { Badge } from '@/components/ui/badge'

/**
 * Open part lines of the active site next to the menu entry (AUT-2783). It reads the query of the
 * shortage list itself, so both show the same number and an order updates both. Hidden at zero.
 */
export function PartsDemandNavBadge() {
  const { t } = useTranslation('nav')
  // The list is per site; a session without one would only get an error.
  const hasNoSite = useAuthSession().data?.activeSiteId === null
  // New shortages come from other users, so re-read once a minute.
  const { data } = usePartsShortages(!hasNoSite, 60_000)
  const counter = useCounterDemand(!hasNoSite, 60_000)
  const count = (data?.length ?? 0) + (counter.data?.length ?? 0)
  if (count === 0) return null
  return (
    <Badge
      variant="secondary"
      className="ml-auto shrink-0 px-1.5 py-0 text-xs"
      aria-label={t('aria.partsDemandOpenLines', { count })}
      data-testid="parts-demand-open-count"
    >
      {count}
    </Badge>
  )
}
