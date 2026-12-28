import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useWorkshopCheckIn, type WorkshopCheckIn } from '@/api/workshop-check-in'
import type { WorkshopOrder } from '@/api/types'
import type { DocumentFact } from '@/components/document/DocumentFactsBar'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateTime } from '@/lib/format'

/** Statuses in which the vehicle may still be in the workshop; in any other the time is only when it was accepted. */
const IN_HOUSE_STATUSES = ['INTAKE', 'IN_PROGRESS', 'COMPLETED', 'INVOICED']
const ITEMS_MAX_LENGTH = 40

/** "2 Schäden, 2 Schlüssel, Kindersitz": what was recorded at check-in, short enough for one line. */
function checkInSummary(checkIn: WorkshopCheckIn, t: TFunction<'workshop'>): string {
  const items = (checkIn.items_left ?? '').replace(/\s+/g, ' ').trim()
  return [
    t('orderHeader.facts.damages', { count: checkIn.damage_markers_json?.length ?? 0 }),
    t('orderHeader.facts.keys', { count: checkIn.key_count ?? 0 }),
    items.length > ITEMS_MAX_LENGTH ? `${items.slice(0, ITEMS_MAX_LENGTH).trimEnd()}…` : items,
  ]
    .filter(Boolean)
    .join(', ')
}

/**
 * The completed check-in in the facts bar, in every order status (AUT-3917): when the vehicle arrived, the way to the
 * signed protocol and what was recorded. Members without the check-in read send no request and see nothing.
 */
export function useCheckInFact(order: WorkshopOrder): DocumentFact | null {
  const { t } = useTranslation('workshop')
  // A planned order has no check-in yet.
  const readable = can(useAccess(), 'workshop.check_in.read') && order.status !== 'SCHEDULED'
  const { data } = useWorkshopCheckIn(order.id, readable)
  if (!readable || data?.status !== 'COMPLETED' || !data.completed_at) return null

  return {
    id: 'check-in',
    label: t(IN_HOUSE_STATUSES.includes(order.status) ? 'orderHeader.facts.inHouseSince' : 'orderHeader.facts.checkIn'),
    value: (
      <span className="inline-flex min-w-0 flex-wrap items-center gap-x-3">
        <span>{formatDateTime(data.completed_at)}</span>
        <Link
          to={APP_ROUTE_PATHS.workshopOrderCheckIn.replace(':id', order.id)}
          data-testid="order-check-in-protocol-link"
          className="inline-flex min-h-11 items-center rounded-sm text-primary underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t('orderHeader.facts.protocol')}
        </Link>
        <span className="min-w-0 break-words font-normal" data-testid="order-check-in-summary">
          {checkInSummary(data, t)}
        </span>
      </span>
    ),
    testId: 'order-in-house-since',
  }
}
