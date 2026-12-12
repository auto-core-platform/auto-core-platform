import { StatusBadge } from '@/components/status/StatusBadge'
import { useRemainingLeaveLabel } from '@/components/hr/useRemainingLeaveLabel'
import { scheduleAverageWorkdayMinutes, type WorkScheduleDayLike } from '@/lib/hr-leave-minutes'

type QueryState<T> = { data?: T; isLoading: boolean; isSuccess?: boolean }

type RemainingLeaveBadgeProps = {
  year: number
  hrMe: QueryState<{ remainingLeaveMinutes: number }>
  myLeave: QueryState<{ remainingMinutes: number }>
  schedule: QueryState<{ current: { days: WorkScheduleDayLike[] } | null }>
}

/**
 * Remaining leave in working days ("Rest: ≈ 25 Tage"), exact minutes in the tooltip. Nothing is shown until the
 * profile, the leave balance and the work schedule are loaded, so the number does not change afterwards; without
 * a schedule the chip falls back to minutes.
 */
export function RemainingLeaveBadge({ year, hrMe, myLeave, schedule }: RemainingLeaveBadgeProps) {
  if (hrMe.isLoading || myLeave.isLoading || schedule.isLoading) return null

  const minutes = myLeave.data?.remainingMinutes ?? hrMe.data?.remainingLeaveMinutes
  // No balance known (for example no employee record is linked to the account): no chip instead of "0".
  if (minutes === undefined) return null
  return <RemainingChip minutes={minutes} averageWorkdayMinutes={scheduleAverageWorkdayMinutes(schedule)} year={year} />
}

function RemainingChip({ minutes, averageWorkdayMinutes, year }: { minutes: number; averageWorkdayMinutes: number; year: number }) {
  const { label, exact } = useRemainingLeaveLabel(minutes, averageWorkdayMinutes, year)
  return (
    <span title={exact}>
      <StatusBadge status='ACTIVE' label={label} />
    </span>
  )
}
