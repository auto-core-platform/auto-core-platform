export const FALLBACK_AVG_WORKDAY_MINUTES = 480

export type WorkScheduleDayLike = {
  isWorking: boolean
  startTime: string | null
  endTime: string | null
  breakMinutes: number
}

export function workdayMinutesFromTimes(
  startTime: string,
  endTime: string,
  breakMinutes: number,
): number {
  const [openHour, openMinute] = startTime.split(':').map(Number)
  const [closeHour, closeMinute] = endTime.split(':').map(Number)
  const grossSpan = closeHour * 60 + closeMinute - (openHour * 60 + openMinute)
  if (grossSpan <= 0 || breakMinutes < 0 || breakMinutes >= grossSpan) {
    return 0
  }
  return grossSpan - breakMinutes
}

export function averageExpectedMinutesPerWorkday(days: WorkScheduleDayLike[]): number {
  const working = days.filter((day) => day.isWorking)
  if (working.length === 0) {
    return FALLBACK_AVG_WORKDAY_MINUTES
  }

  const total = working.reduce((sum, day) => {
    if (!day.startTime || !day.endTime) {
      return sum
    }
    return sum + workdayMinutesFromTimes(day.startTime, day.endTime, day.breakMinutes)
  }, 0)

  return Math.round(total / working.length)
}

export function daysToMinutes(days: number, avgMinutesPerWorkday: number): number {
  return Math.round(days * avgMinutesPerWorkday)
}

type ScheduleVersionLike = { days: WorkScheduleDayLike[]; effectiveFrom?: string }
type ScheduleQueryLike = {
  isSuccess?: boolean
  data?: { current: ScheduleVersionLike | null; history?: ScheduleVersionLike[] }
}

/** Current version, else the earliest future version (hire date ahead), else null. */
function applicableScheduleVersion(data: NonNullable<ScheduleQueryLike['data']>): ScheduleVersionLike | null {
  if (data.current) return data.current
  const upcoming = [...(data.history ?? [])].sort((a, b) => (a.effectiveFrom ?? '').localeCompare(b.effectiveFrom ?? ''))
  return upcoming[0] ?? null
}

/** Average workday of a loaded schedule; 480 without any version (conversion basis for typed-in days, like the server); `whileLoading` (default 0 = unknown) until it is loaded, so no number is based on a guess. */
export function scheduleAverageWorkdayMinutes(schedule: ScheduleQueryLike, whileLoading = 0): number {
  if (!schedule.isSuccess) return whileLoading
  const version = schedule.data ? applicableScheduleVersion(schedule.data) : null
  return version ? averageExpectedMinutesPerWorkday(version.days) : FALLBACK_AVG_WORKDAY_MINUTES
}

/** Display only: like `scheduleAverageWorkdayMinutes`, but 0 (unknown, leave shown in minutes) when no schedule version exists. */
export function displayAverageWorkdayMinutes(schedule: ScheduleQueryLike): number {
  if (!schedule.isSuccess) return 0
  const version = schedule.data ? applicableScheduleVersion(schedule.data) : null
  return version ? averageExpectedMinutesPerWorkday(version.days) : 0
}

/** Leave minutes as working days (one decimal), or null when the average workday is unknown. */
export function approxLeaveDays(minutes: number, avgMinutesPerWorkday: number): number | null {
  if (avgMinutesPerWorkday <= 0) {
    return null
  }

  return Math.round((minutes / avgMinutesPerWorkday) * 10) / 10
}

/**
 * Remaining leave minutes after the allowance and/or carryover change (null = unchanged).
 * A pro-rated entitlement (hire year) scales with the new allowance, as the server applies it.
 */
export function projectedLeaveRemaining(
  employee: {
    annualLeaveMinutes: number
    entitledLeaveMinutes: number
    carryoverMinutes: number
    remainingLeaveMinutes: number
  },
  newAllowanceMinutes: number | null,
  newCarryoverMinutes: number | null,
): number | null {
  const allowanceChanged = newAllowanceMinutes !== null && newAllowanceMinutes !== employee.annualLeaveMinutes
  const carryoverChanged = newCarryoverMinutes !== null && newCarryoverMinutes !== employee.carryoverMinutes
  if (!allowanceChanged && !carryoverChanged) return null
  let delta = 0
  if (allowanceChanged) {
    const newEntitled =
      employee.annualLeaveMinutes > 0
        ? Math.round((employee.entitledLeaveMinutes * newAllowanceMinutes) / employee.annualLeaveMinutes)
        : newAllowanceMinutes
    delta += newEntitled - employee.entitledLeaveMinutes
  }
  if (carryoverChanged) delta += newCarryoverMinutes - employee.carryoverMinutes
  return employee.remainingLeaveMinutes + delta
}
