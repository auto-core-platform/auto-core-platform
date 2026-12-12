import { useRemainingLeaveLabel } from './useRemainingLeaveLabel'

export type EmployeeRemainingLeave = { minutes: number; year: number }

type TeamLeaveRestProps = {
  employeeId: string
  remaining: EmployeeRemainingLeave | undefined
  /** Workday length of the employee; 0 or unknown falls back to minutes. */
  averageWorkdayMinutes?: number
}

function RemainingText({ employeeId, remaining, averageWorkdayMinutes = 0 }: TeamLeaveRestProps & { remaining: EmployeeRemainingLeave }) {
  const { label, exact } = useRemainingLeaveLabel(remaining.minutes, averageWorkdayMinutes, remaining.year)
  return (
    <span className='block text-xs font-normal text-muted-foreground' title={exact} data-testid={`leave-rest-${employeeId}`}>
      {label}
    </span>
  )
}

/** Remaining leave under the employee name; nothing while it is unknown (non-admins, no figures). */
export function TeamLeaveRest(props: TeamLeaveRestProps) {
  return props.remaining ? <RemainingText {...props} remaining={props.remaining} /> : null
}
