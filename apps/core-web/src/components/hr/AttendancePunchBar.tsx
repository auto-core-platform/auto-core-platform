import type { LucideIcon } from 'lucide-react'
import { LogIn, LogOut, Pause, Stethoscope } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { components } from '@/api/generated/openapi'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { cn } from '@/lib/utils'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
type AttendanceState = components['schemas']['AttendanceState']
type AttendanceEventType = components['schemas']['AttendanceEventType']

type AttendancePunchAction = {
  type: AttendanceEventType
  labelKey: 'punchBar.clockIn' | 'punchBar.pause' | 'punchBar.doctor' | 'punchBar.clockOut'
  Icon: LucideIcon
  enabledStates: readonly AttendanceState[]
}

export type AttendancePunchBarProps = {
  state: components['schemas']['AttendanceState']
  pending?: boolean
  disabled?: boolean
  statusLabel?: string
  /** Booked leave blocks clock-in (AUT-2685): the button is disabled and the reason shows under the bar. */
  clockInBlockedByLeave?: boolean
  /** Other fixed reason that blocks CLOCK_IN (AUT-2998: deactivated employee); shown under the bar. */
  clockInBlockedReason?: string
  size?: 'default' | 'compact'
  /** 44px minimum targets for tablet mechanic queue (does not change global Button sizes). */
  touchFriendly?: boolean
  onPunch: (type: components['schemas']['AttendanceEventType']) => void
}

const LEAVE_REASON_ID = 'punch-clock-in-leave-reason'

const attendanceActions: readonly AttendancePunchAction[] = [
  {
    type: 'CLOCK_IN',
    labelKey: 'punchBar.clockIn',
    Icon: LogIn,
    enabledStates: ['CLOCKED_OUT', 'PAUSED', 'AT_DOCTOR'],
  },
  {
    type: 'PAUSE',
    labelKey: 'punchBar.pause',
    Icon: Pause,
    enabledStates: ['CLOCKED_IN'],
  },
  {
    type: 'DOCTOR',
    labelKey: 'punchBar.doctor',
    Icon: Stethoscope,
    enabledStates: ['CLOCKED_IN'],
  },
  {
    type: 'CLOCK_OUT',
    labelKey: 'punchBar.clockOut',
    Icon: LogOut,
    enabledStates: ['CLOCKED_IN', 'PAUSED', 'AT_DOCTOR'],
  },
]

/** CLOCK_IN doubles as "end pause" / "back from doctor"; label it by the state the user returns from. */
function resolvePunchLabelKey(
  action: Pick<AttendancePunchAction, 'type' | 'labelKey'>,
  state: AttendanceState,
): AttendancePunchAction['labelKey'] | 'punchBar.resumeFromPause' | 'punchBar.resumeFromDoctor' {
  if (action.type !== 'CLOCK_IN') return action.labelKey
  if (state === 'PAUSED') return 'punchBar.resumeFromPause'
  if (state === 'AT_DOCTOR') return 'punchBar.resumeFromDoctor'
  return action.labelKey
}

function isActionEnabled(
  action: AttendancePunchAction,
  state: AttendanceState,
  pending: boolean,
): boolean {
  return !pending && action.enabledStates.includes(state)
}

/** Enabled/primary/described-by of one punch button; booked leave disables CLOCK_IN (AUT-2685). */
function resolveActionState(
  action: AttendancePunchAction,
  state: AttendanceState,
  busy: boolean,
  clockInBlocked: boolean,
): { enabled: boolean; isPrimary: boolean; describedBy: boolean } {
  const blockedByLeave = action.type === 'CLOCK_IN' && clockInBlocked
  const enabled = isActionEnabled(action, state, busy) && !blockedByLeave
  return { enabled, isPrimary: action.type === 'CLOCK_IN' && enabled, describedBy: blockedByLeave }
}

/** Why CLOCK_IN is blocked: booked leave (only while clocked out) or another fixed reason; the reason line shows only while Kommen would otherwise be usable. */
function resolveClockInBlock(
  state: AttendanceState,
  blockedByLeave: boolean,
  leaveText: string,
  otherReason: string | undefined,
): { reason: string | null; blocked: boolean } {
  const leaveBlocks = blockedByLeave && state === 'CLOCKED_OUT'
  if (leaveBlocks) return { reason: leaveText, blocked: true }
  const reason = otherReason && attendanceActions.some((action) => action.type === 'CLOCK_IN' && action.enabledStates.includes(state)) ? otherReason : null
  return { reason, blocked: Boolean(otherReason) }
}

export function AttendancePunchBar({
  state,
  pending = false,
  disabled = false,
  statusLabel,
  clockInBlockedByLeave = false,
  clockInBlockedReason,
  size = 'default',
  touchFriendly = false,
  onPunch,
}: AttendancePunchBarProps) {
  const { status: bundleStatus } = useLazyNamespaceBundleReady(['hr'])
  const { t } = useTranslation('hr')

  if (bundleStatus !== 'ready') {
    return null
  }

  const isCompact = size === 'compact'
  const { reason: leaveReason, blocked: clockInBlocked } = resolveClockInBlock(
    state,
    clockInBlockedByLeave,
    t('punchBar.clockInOnLeave'),
    clockInBlockedReason,
  )

  return (
    <div className='flex flex-col gap-1'>
      <div className={cn('flex items-center gap-2 max-lg:flex-wrap', isCompact && 'gap-1')}>
        <span role="status" aria-live="polite" aria-atomic="true">
          <StatusBadge
            status={state}
            label={statusLabel}
            className={cn(isCompact && 'px-2 py-0.5 text-xs')}
          />
        </span>
        {attendanceActions.map((action) => {
          const { type, Icon } = action
          const label = t(resolvePunchLabelKey(action, state))
          const { enabled, isPrimary, describedBy } = resolveActionState(action, state, pending || disabled, clockInBlocked)

          return (
            <Button
              key={type}
              type="button"
              variant={isPrimary ? 'default' : 'outline'}
              size={isCompact && !touchFriendly ? 'sm' : 'default'}
              className={touchFriendly ? 'min-h-11' : undefined}
              disabled={!enabled}
              aria-describedby={describedBy ? disabledReasonDescribedBy(LEAVE_REASON_ID, leaveReason) : undefined}
              onClick={() => onPunch(type)}
            >
              <Icon aria-hidden="true" />
              <span>{label}</span>
            </Button>
          )
        })}
      </div>
      <DisabledReason id={LEAVE_REASON_ID} reason={leaveReason} />
    </div>
  )
}
