import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { WorkshopCapacityWeek } from '@/api/workshop'
import { formatHours } from '@/features/workshop/capacity/capacity-format'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

type CapacityDay = WorkshopCapacityWeek['days'][number]

/**
 * AUT-3835: open leave requests of the day; the available hours change only on approval.
 * Only who may decide gets the link to the requests.
 */
export function CapacityPendingLeave({ day }: { day: CapacityDay }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const pending = day.pendingLeave
  if (day.isClosed || !pending) return null

  const count = t('capacity.weekGrid.pendingLeave', { count: pending.count })
  const label = pending.hours > 0 ? `${count} (−${formatHours(pending.hours)})` : count
  const className = 'block text-xs font-medium text-foreground'
  if (!can(access, 'hr.leave.decide')) {
    return (
      <span className={className} data-testid="capacity-day-pending-leave">
        {label}
      </span>
    )
  }
  return (
    <Link
      to={APP_ROUTE_PATHS.hrLeave}
      className={`${className} min-h-11 content-center underline underline-offset-4`}
      data-testid="capacity-day-pending-leave"
    >
      {label}
    </Link>
  )
}
