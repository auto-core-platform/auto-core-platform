import type { LeaveRequest } from '@/api/hr'

/** `ABSENT` is what roles without leave-management rights see for every colleague booking (privacy). */
export type LeaveTypeValue = LeaveRequest['leaveType']

export type BookableLeaveType = Exclude<LeaveTypeValue, 'ABSENT'>

export const DEFAULT_LEAVE_TYPE: BookableLeaveType = 'VACATION'

export const BOOKABLE_LEAVE_TYPES: readonly BookableLeaveType[] = [
  'VACATION',
  'TIME_OFF_IN_LIEU',
  'SICK',
  'SPECIAL',
  'VOCATIONAL_SCHOOL',
  'OTHER',
]

/** Only vacation reduces the remaining leave. */
export function deductsLeave(type: LeaveTypeValue): boolean {
  return type === 'VACATION'
}

/** Employees cancel only their own vacation; every other type was entered by the office, which keeps the record. */
export function canSelfCancelLeaveType(type: LeaveTypeValue | undefined): boolean {
  return deductsLeave(type ?? DEFAULT_LEAVE_TYPE)
}

const SUCCESS = 'border-success/30 bg-success/10 text-success'
const INFO = 'border-info/30 bg-info/10 text-info'
const WARNING = 'border-warning/40 bg-warning/10 text-warning'
const DESTRUCTIVE = 'border-destructive/30 bg-destructive/10 text-destructive'
const NEUTRAL = 'border-border bg-muted text-muted-foreground'

const LEAVE_TYPE_CLASS: Record<LeaveTypeValue, string> = {
  VACATION: SUCCESS,
  TIME_OFF_IN_LIEU: INFO,
  SICK: DESTRUCTIVE,
  SPECIAL: WARNING,
  VOCATIONAL_SCHOOL: INFO,
  OTHER: NEUTRAL,
  ABSENT: NEUTRAL,
}

/** Calendar colour per type; the label always carries the same meaning. */
export function leaveTypeClass(type: LeaveTypeValue | undefined): string {
  return LEAVE_TYPE_CLASS[type ?? DEFAULT_LEAVE_TYPE]
}

export function leaveTypeLabelKey(type: LeaveTypeValue | undefined): `leave.types.${LeaveTypeValue}` {
  return `leave.types.${type ?? DEFAULT_LEAVE_TYPE}`
}

/** Short calendar label so the type fits a bar or badge; the full label stays in title and aria. */
export function leaveTypeShortKey(type: LeaveTypeValue | undefined): `leave.typesShort.${LeaveTypeValue}` {
  return `leave.typesShort.${type ?? DEFAULT_LEAVE_TYPE}`
}
