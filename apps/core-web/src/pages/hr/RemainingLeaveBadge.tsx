import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status/StatusBadge'
import { useRemainingLeaveLabel } from '@/components/hr/useRemainingLeaveLabel'
import { formatNumber } from '@/lib/format'
import { approxLeaveDays, scheduleAverageWorkdayMinutes, type WorkScheduleDayLike } from '@/lib/hr-leave-minutes'

type QueryState<T> = { data?: T; isLoading: boolean; isSuccess?: boolean }

type RemainingLeaveBadgeProps = {
  year: number
  hrMe: QueryState<{ remainingLeaveMinutes: number }>
  myLeave: QueryState<{ remainingMinutes: number; pendingMinutes?: number }>
  /** Mechanics: no schedule access, the badge falls back to its default workday. */
  schedule?: QueryState<{ current: { days: WorkScheduleDayLike[] } | null }>
  /** Own average workday from /hr/me (readable by every role with an employee record); 0 = unknown. */
  averageWorkdayMinutes?: number
}

const NO_SCHEDULE = { isLoading: false, isSuccess: true, data: { current: null } } as const

/**
 * Remaining leave in working days ("Rest: ≈ 25 Tage"), exact minutes in the tooltip. Nothing is shown until the
 * profile, the leave balance and the work schedule are loaded, so the number does not change afterwards; without
 * a schedule the chip falls back to minutes.
 */
export function RemainingLeaveBadge({ year, hrMe, myLeave, schedule, averageWorkdayMinutes: ownMinutes }: RemainingLeaveBadgeProps) {
  if (hrMe.isLoading || myLeave.isLoading || schedule?.isLoading) return null

  const minutes = myLeave.data?.remainingMinutes ?? hrMe.data?.remainingLeaveMinutes
  // No balance known (for example no employee record is linked to the account): no chip instead of "0".
  if (minutes === undefined) return null
  const averageWorkdayMinutes = ownMinutes ?? scheduleAverageWorkdayMinutes(schedule ?? NO_SCHEDULE)
  return (
    <>
      <RemainingChip minutes={minutes} averageWorkdayMinutes={averageWorkdayMinutes} year={year} />
      <PendingChip minutes={myLeave.data?.pendingMinutes ?? 0} averageWorkdayMinutes={averageWorkdayMinutes} />
    </>
  )
}

/** Open requests already reserve the balance ("vorgemerkt"); nothing is shown without any. */
function PendingChip({ minutes, averageWorkdayMinutes }: { minutes: number; averageWorkdayMinutes: number }) {
  const { t } = useTranslation('hr')
  if (minutes <= 0) return null
  const days = approxLeaveDays(minutes, averageWorkdayMinutes)
  const amount = days === null ? t('leaveMinutes.min', { count: minutes }) : t('leaveMinutes.days', { count: days, days: formatNumber(days, { maximumFractionDigits: 1 }) })
  return (
    <span data-testid='leave-pending-chip'>
      <StatusBadge status='REQUESTED' label={t('leave.pending.reserved', { amount })} />
    </span>
  )
}

function RemainingChip({ minutes, averageWorkdayMinutes, year }: { minutes: number; averageWorkdayMinutes: number; year: number }) {
  const { label, exact } = useRemainingLeaveLabel(minutes, averageWorkdayMinutes, year)
  return (
    <span title={exact}>
      <StatusBadge status='ACTIVE' label={label} />
    </span>
  )
}
