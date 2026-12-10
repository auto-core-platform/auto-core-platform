import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import {
  useBookingRequestHistory,
  type BookingRequestHistoryItem,
} from '@/api/online-booking'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDateTime } from '@/lib/format'

function HistoryCard({ item }: { item: BookingRequestHistoryItem }) {
  const { t } = useTranslation('workshop')
  return (
    <Card data-testid="booking-request-history-card">
      <CardContent className="space-y-2 pt-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="break-words font-medium">{item.customerName}</p>
            <p className="break-words text-sm text-muted-foreground">
              {[item.plate, item.vehicleLabel].filter(Boolean).join(' · ')}
            </p>
          </div>
          <Badge variant={item.status === 'ACCEPTED' ? 'default' : 'secondary'}>
            {t(`bookingRequests.status.${item.status}`)}
          </Badge>
        </div>
        <dl className="grid gap-1 text-sm">
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-muted-foreground">{t('bookingRequests.type')}</dt>
            <dd>{item.appointmentTypeName}</dd>
          </div>
          {item.slotStartAt ? (
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-muted-foreground">{t('bookingRequests.slot')}</dt>
              <dd>{formatDateTime(item.slotStartAt)}</dd>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-muted-foreground">{t('bookingRequests.decidedAt')}</dt>
            <dd>{formatDateTime(item.decidedAt)}</dd>
          </div>
          {item.reason ? (
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-muted-foreground">{t('bookingRequests.reason')}</dt>
              <dd>{t(`bookingRequests.reasons.${item.reason}`)}</dd>
            </div>
          ) : null}
        </dl>
        {item.orderId ? (
          <Button asChild variant="outline" className="max-md:min-h-11">
            <Link to={`/workshop/orders/${item.orderId}`}>
              {t('bookingRequests.openOrder', { number: item.orderNumber ?? '' })}
            </Link>
          </Button>
        ) : null}
      </CardContent>
    </Card>
  )
}

export function BookingRequestHistory({ q }: { q: string }) {
  const { t } = useTranslation('workshop')
  const history = useBookingRequestHistory(q)
  if (history.isError && !history.data) {
    return (
      <div role="alert" className="rounded-xl border p-6 text-sm text-destructive">
        <p>{t('bookingRequests.loadFailed')}</p>
      </div>
    )
  }
  if (!history.data) return <Skeleton className="h-40 w-full rounded-xl" />
  const pages = history.data.pages
  const items = pages.flatMap((page) => page.items)
  const expiredThisWeek = pages[0]?.expiredThisWeek ?? 0
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground" data-testid="booking-requests-expired-week">
        {t('bookingRequests.expiredThisWeek', { count: expiredThisWeek })}
      </p>
      {items.length === 0 ? (
        <Empty className="rounded-xl border">
          <EmptyDescription>{t(q ? 'bookingRequests.historyNoMatch' : 'bookingRequests.historyEmpty')}</EmptyDescription>
        </Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => (
            <HistoryCard key={item.id} item={item} />
          ))}
        </div>
      )}
      {history.hasNextPage ? (
        <Button
          variant="outline"
          className="max-md:min-h-11"
          disabled={history.isFetchingNextPage}
          onClick={() => void history.fetchNextPage()}
        >
          {t('bookingRequests.loadMore')}
        </Button>
      ) : null}
    </div>
  )
}
