import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { useBookingRequestSummary } from '@/api/online-booking'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { DashboardLinkCard } from '@/components/dashboard/DashboardLinkCard'
import { Skeleton } from '@/components/ui/skeleton'
import { isBookingRequestExpiringSoon } from '@/features/booking-requests/booking-request-urgency'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateTime } from '@/lib/format'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
import { cn } from '@/lib/utils'

function BookingRequestsDashboardWidgetContent() {
  const { t } = useTranslation('workshop')
  const { data, isLoading, isError, refetch } = useBookingRequestSummary()
  const expiring = isBookingRequestExpiringSoon(data?.nextExpiresAt)

  return (
    <DashboardLinkCard to={APP_ROUTE_PATHS.workshopBookingRequests} title={t('bookingRequests.dashboardTitle')}>
      {isLoading ? (
        <Skeleton className="h-9 w-12" />
      ) : isError ? (
        <DashboardCardError onRetry={() => void refetch()} />
      ) : (
        <div className="space-y-1">
          <div className="text-3xl font-bold" data-testid="booking-requests-dashboard-count">{data?.count ?? 0}</div>
          <p className={cn('text-sm', expiring ? 'font-medium text-destructive' : 'text-muted-foreground')}>
            {data?.nextExpiresAt
              ? t('bookingRequests.dashboardNextExpiry', { time: formatDateTime(data.nextExpiresAt) })
              : t('bookingRequests.dashboardNone')}
          </p>
        </div>
      )}
    </DashboardLinkCard>
  )
}

/** Dashboard card "Online-Anfragen" for staff who may read booking requests while online booking is on (AUT-1885). */
export function BookingRequestsDashboardWidget() {
  const access = useAccess()
  const { data: session } = useAuthSession()
  const { status: bundleStatus } = useLazyNamespaceBundleReady(['workshop'])
  if (session?.onlineBookingEnabled !== true || !can(access, 'online_booking.request.read') || bundleStatus !== 'ready') {
    return null
  }
  return <BookingRequestsDashboardWidgetContent />
}
