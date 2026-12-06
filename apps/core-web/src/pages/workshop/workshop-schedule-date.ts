import {
  addLocalDays,
  formatDateLabel,
  formatLocalDateInZone,
  formatTimeInZone,
  parseHhMm,
  zonedWallClockToUtc,
} from '@/lib/format'

const DATE_OPTION_DAYS = 14
const RESCHEDULABLE_STATUSES = ['SCHEDULED', 'INTAKE']

export function canRescheduleWorkshopOrder(order: {
  status: string
  bayId?: string | null
  scheduledStartAt?: string | null
  scheduledEndAt?: string | null
}): boolean {
  return (
    RESCHEDULABLE_STATUSES.includes(order.status) &&
    Boolean(order.bayId && order.scheduledStartAt && order.scheduledEndAt)
  )
}

export function workshopScheduleDateOptions(
  anchor: Date,
  timeZone: string,
  currentDate: string | null,
) {
  const start = formatLocalDateInZone(anchor, timeZone)
  const dates = new Set<string>()
  for (let offset = 0; offset < DATE_OPTION_DAYS; offset += 1) {
    dates.add(addLocalDays(start, offset))
  }
  if (currentDate) dates.add(currentDate)
  return [...dates].sort().map((date) => ({
    value: date,
    label: formatDateLabel(date, timeZone),
  }))
}

/** Moves a booked window onto another local day and keeps its duration. */
export function shiftScheduleToLocalDate(
  startIso: string,
  endIso: string,
  date: string,
  timeZone: string,
) {
  const startTime = formatTimeInZone(startIso, timeZone)
  if (!startTime) return null
  const durationMs = new Date(endIso).getTime() - new Date(startIso).getTime()
  if (durationMs <= 0) return null
  const { hour, minute } = parseHhMm(startTime)
  const [year, month, day] = date.split('-').map(Number)
  if (!year || !month || !day) return null
  const start = zonedWallClockToUtc(timeZone, year, month, day, hour, minute)
  return {
    scheduledStartAt: start.toISOString(),
    scheduledEndAt: new Date(start.getTime() + durationMs).toISOString(),
  }
}

const TIME_EDITABLE_STATUSES = ['SCHEDULED', 'INTAKE', 'IN_PROGRESS']

/** Start, end and duration are editable for planned orders; a running order only gets a later end. */
export function canEditWorkshopOrderTimes(order: {
  status: string
  bayId?: string | null
  scheduledStartAt?: string | null
  scheduledEndAt?: string | null
}): boolean {
  return (
    TIME_EDITABLE_STATUSES.includes(order.status) &&
    Boolean(order.bayId && order.scheduledStartAt && order.scheduledEndAt)
  )
}

/** Running orders keep their start: only the end may move, and only later. */
export function isEndOnlySchedule(status: string): boolean {
  return status === 'IN_PROGRESS'
}

/** Applies local start and end wall-clock times to the local day of the current start. */
export function scheduleFromLocalTimes(
  startIso: string,
  startTime: string,
  endTime: string,
  timeZone: string,
) {
  const date = formatLocalDateInZone(new Date(startIso), timeZone)
  const [year, month, day] = date.split('-').map(Number)
  const begin = parseHhMm(startTime)
  const finish = parseHhMm(endTime)
  const start = zonedWallClockToUtc(timeZone, year, month, day, begin.hour, begin.minute)
  const end = zonedWallClockToUtc(timeZone, year, month, day, finish.hour, finish.minute)
  if (end <= start) return null
  return { scheduledStartAt: start.toISOString(), scheduledEndAt: end.toISOString() }
}

/** Prolongs a window by whole minutes. */
export function extendEndByMinutes(endIso: string, minutes: number): string {
  return new Date(new Date(endIso).getTime() + minutes * 60_000).toISOString()
}
