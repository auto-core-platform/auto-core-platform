import type { LucideIcon } from 'lucide-react'
import { LogIn, LogOut, Pause, Stethoscope } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { components } from '@/api/generated/openapi'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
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
  size?: 'default' | 'compact'
  /** 44px minimum targets for tablet mechanic queue (does not change global Button sizes). */
  touchFriendly?: boolean
  onPunch: (type: components['schemas']['AttendanceEventType']) => void
}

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

export function AttendancePunchBar({
  state,
  pending = false,
  disabled = false,
  statusLabel,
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

  return (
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
        const isPrimary = type === 'CLOCK_IN' && isActionEnabled(action, state, pending || disabled)

        return (
          <Button
            key={type}
            type="button"
            variant={isPrimary ? 'default' : 'outline'}
            size={isCompact && !touchFriendly ? 'sm' : 'default'}
            className={touchFriendly ? 'min-h-11' : undefined}
            disabled={!isActionEnabled(action, state, pending || disabled)}
            onClick={() => onPunch(type)}
          >
            <Icon aria-hidden="true" />
            <span>{label}</span>
          </Button>
        )
      })}
    </div>
  )
}
