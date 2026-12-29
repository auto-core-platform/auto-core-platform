import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useWorkshopCheckIn, type WorkshopCheckIn } from '@/api/workshop-check-in'
import type { WorkshopOrder } from '@/api/types'
import { DocumentRow, ROW_ACTION } from '@/components/document/DocumentRows'
import { Button } from '@/components/ui/button'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateTime } from '@/lib/format'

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
 * The completed check-in among the lines of the car, in every order status (AUT-3917): when the vehicle arrived, what
 * was recorded and the way to the signed protocol. Members without the check-in read send no request and see nothing.
 */
export function OrderCheckInRow({ order }: { order: Pick<WorkshopOrder, 'id' | 'status'> }) {
  const { t } = useTranslation('workshop')
  // A planned order has no check-in yet.
  const readable = can(useAccess(), 'workshop.check_in.read') && order.status !== 'SCHEDULED'
  const { data } = useWorkshopCheckIn(order.id, readable)
  if (!readable || data?.status !== 'COMPLETED' || !data.completed_at) return null
  return (
    <DocumentRow
      title={t('orderHeader.facts.checkIn')}
      testId="order-check-in-row"
      info={
        <span className="flex flex-wrap gap-x-3">
          <span className="text-foreground">{formatDateTime(data.completed_at)}</span>
          <span className="min-w-0 break-words" data-testid="order-check-in-summary">{checkInSummary(data, t)}</span>
        </span>
      }
      action={
        <Button variant="outline" size="sm" className={ROW_ACTION} asChild>
          <Link to={APP_ROUTE_PATHS.workshopOrderCheckIn.replace(':id', order.id)} aria-label={t('orderHeader.facts.protocol')}>
            {t('orderHeader.facts.openProtocol')}
          </Link>
        </Button>
      }
    />
  )
}
