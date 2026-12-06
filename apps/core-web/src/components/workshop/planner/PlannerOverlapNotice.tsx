import { TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PlannerBooking } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { countMechanicOverlaps, firstMechanicOverlap } from '@/features/workshop/planner/planner-overlaps'
import { formatLocalDate } from '@/features/workshop/planner/planner-time'
import type { PlannerViewMode } from './PlannerViewToggle'

type PlannerOverlapNoticeProps = {
  bookings: PlannerBooking[]
  viewMode: PlannerViewMode
  timezone: string
  onShowDay: (date: string) => void
}

export function PlannerOverlapNotice({ bookings, viewMode, timezone, onShowDay }: PlannerOverlapNoticeProps) {
  const { t } = useTranslation('workshop')
  const count = countMechanicOverlaps(bookings)
  const first = firstMechanicOverlap(bookings)
  if (count === 0 || !first) return null

  const jump = () => {
    if (viewMode === 'week') {
      onShowDay(formatLocalDate(new Date(first.scheduledStartAt), timezone))
      return
    }
    document.querySelector(`[data-testid="planner-booking-${first.orderId}"]`)?.scrollIntoView({ block: 'center' })
  }

  return (
    <div
      role="status"
      data-testid="planner-overlap-notice"
      className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground"
    >
      <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden />
      <span className="font-medium">{t('planner.overlap.count', { count })}</span>
      <Button variant="outline" size="sm" className="ml-auto max-md:min-h-11" onClick={jump}>
        {t('planner.overlap.show')}
      </Button>
    </div>
  )
}
