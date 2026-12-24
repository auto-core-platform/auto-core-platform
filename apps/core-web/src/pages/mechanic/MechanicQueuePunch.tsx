import { AttendancePunchBar } from '@/components/hr/AttendancePunchBar'
import { MyAttendanceRequests } from '@/components/hr/MyAttendanceRequests'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { HrClockResponse } from '@/api/hr'
import type { PunchClockPayload } from '@/api/hr'
import { getErrorStatus } from '@/lib/error-utils'

type MechanicQueuePunchProps = {
  clockResponse: HrClockResponse | undefined
  clockError: unknown
  isPunchPending: boolean
  onPunch: (type: PunchClockPayload['type']) => void
}

/**
 * Below lg the bottom bar is the one place to punch; the queue head only shows the current state as a chip
 * (see MechanicQueuePunchChip). From lg up the full punch bar stays in the head.
 */
export function MechanicQueuePunch({
  clockResponse,
  clockError,
  isPunchPending,
  onPunch,
}: MechanicQueuePunchProps) {
  if (!clockResponse || getErrorStatus(clockError) === 403) return null

  return (
    <div className="max-lg:hidden">
      <AttendancePunchBar
        state={clockResponse.state}
        clockInBlockedByLeave={clockResponse.leaveBlocksClockIn === true}
        pending={isPunchPending}
        touchFriendly
        onPunch={onPunch}
      />
      <div className="mt-2">
        <MyAttendanceRequests timezone={clockResponse.timezone} />
      </div>
    </div>
  )
}

/** Read-only clock state below lg, shown under the head row. */
export function MechanicQueuePunchChip({
  clockResponse,
  clockError,
}: Pick<MechanicQueuePunchProps, 'clockResponse' | 'clockError'>) {
  if (!clockResponse || getErrorStatus(clockError) === 403) return null

  return (
    <div className="-mt-1 lg:hidden" data-testid="mechanic-queue-punch-chip">
      <StatusBadge status={clockResponse.state} />
    </div>
  )
}
