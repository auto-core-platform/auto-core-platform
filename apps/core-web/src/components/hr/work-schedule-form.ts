import type { EmployeeWorkScheduleDay } from '@/api/hr'
import { i18n } from '@/lib/i18n'

export const ISO_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const

type WeekdayLabelKey =
  | 'workSchedule.weekdays.1'
  | 'workSchedule.weekdays.2'
  | 'workSchedule.weekdays.3'
  | 'workSchedule.weekdays.4'
  | 'workSchedule.weekdays.5'
  | 'workSchedule.weekdays.6'
  | 'workSchedule.weekdays.7'

const WEEKDAY_LABEL_KEY: Record<(typeof ISO_WEEKDAYS)[number], WeekdayLabelKey> = {
  1: 'workSchedule.weekdays.1',
  2: 'workSchedule.weekdays.2',
  3: 'workSchedule.weekdays.3',
  4: 'workSchedule.weekdays.4',
  5: 'workSchedule.weekdays.5',
  6: 'workSchedule.weekdays.6',
  7: 'workSchedule.weekdays.7',
}

export function weekdayLabel(weekday: number): string {
  const key = WEEKDAY_LABEL_KEY[weekday as (typeof ISO_WEEKDAYS)[number]]
  return key ? i18n.t(key, { ns: 'hr' }) : String(weekday)
}

export const DEFAULT_WORKING_DAY: Omit<EmployeeWorkScheduleDay, 'weekday'> = {
  isWorking: true,
  startTime: '07:30',
  endTime: '17:00',
  breakMinutes: 0,
}

export const DEFAULT_NON_WORKING_DAY: Omit<EmployeeWorkScheduleDay, 'weekday'> = {
  isWorking: false,
  startTime: null,
  endTime: null,
  breakMinutes: 0,
}

export type ScheduleDayFormState = EmployeeWorkScheduleDay

export function buildDefaultDays(): ScheduleDayFormState[] {
  return ISO_WEEKDAYS.map((weekday) => ({
    weekday,
    ...(weekday <= 5 ? DEFAULT_WORKING_DAY : DEFAULT_NON_WORKING_DAY),
  }))
}

export function daysFromVersion(
  days: Array<{
    weekday: number
    isWorking: boolean
    startTime: string | null
    endTime: string | null
    breakMinutes: number
  }>,
): ScheduleDayFormState[] {
  const byWeekday = new Map(days.map((day) => [day.weekday, day]))
  return ISO_WEEKDAYS.map((weekday) => {
    const existing = byWeekday.get(weekday)
    if (!existing) {
      return { weekday, ...DEFAULT_NON_WORKING_DAY }
    }
    return {
      weekday,
      isWorking: existing.isWorking,
      startTime: existing.startTime,
      endTime: existing.endTime,
      breakMinutes: existing.breakMinutes,
    }
  })
}

export function normalizeDaysForSubmit(days: ScheduleDayFormState[]): EmployeeWorkScheduleDay[] {
  return days.map((day) => {
    if (!day.isWorking) {
      return {
        weekday: day.weekday,
        isWorking: false,
        startTime: null,
        endTime: null,
        breakMinutes: 0,
      }
    }

    return {
      weekday: day.weekday,
      isWorking: true,
      startTime: day.startTime,
      endTime: day.endTime,
      breakMinutes: day.breakMinutes,
    }
  })
}

/** Working day whose end is not after its start (a night window is not supported). */
export function isEndNotAfterStart(day: ScheduleDayFormState): boolean {
  if (!day.isWorking || !day.startTime || !day.endTime) return false
  return day.endTime <= day.startTime
}

export function validateDays(days: ScheduleDayFormState[]): string | null {
  if (days.length !== 7) {
    return i18n.t('hr:workSchedule.validation.mustHaveSevenDays')
  }

  const weekdays = new Set(days.map((day) => day.weekday))
  if (weekdays.size !== 7) {
    return i18n.t('hr:workSchedule.validation.eachWeekdayOnce')
  }

  for (const day of days) {
    const dayLabel = weekdayLabel(day.weekday)
    if (!day.isWorking) {
      if (day.startTime || day.endTime) {
        return i18n.t('hr:workSchedule.validation.noTimesWhenNotWorking', { day: dayLabel })
      }
      continue
    }

    if (!day.startTime || !day.endTime) {
      return i18n.t('hr:workSchedule.validation.requiresTimes', { day: dayLabel })
    }

    const [startHour, startMinute] = day.startTime.split(':').map(Number)
    const [endHour, endMinute] = day.endTime.split(':').map(Number)
    const grossSpan = endHour * 60 + endMinute - (startHour * 60 + startMinute)
    if (grossSpan <= 0) {
      return i18n.t('hr:workSchedule.validation.endAfterStart', { day: dayLabel })
    }
    if (day.breakMinutes < 0 || day.breakMinutes >= grossSpan) {
      return i18n.t('hr:workSchedule.validation.breakShorterThanDay', { day: dayLabel })
    }
  }

  return null
}

function sameDays(left: ScheduleDayFormState[], right: ScheduleDayFormState[]): boolean {
  return JSON.stringify(normalizeDaysForSubmit(left)) === JSON.stringify(normalizeDaysForSubmit(right))
}

export type ScheduleDirtyInput = {
  /** False while the form still mirrors nothing (loading) or the user cannot edit. */
  active: boolean
  savedDays: ScheduleDayFormState[] | null
  savedSiteId: string
  correctionDays: ScheduleDayFormState[]
  siteId: string
  versionOpen: boolean
  newVersionDays: ScheduleDayFormState[]
  effectiveFrom: string
  defaultEffectiveFrom: string
}

/** True when the editor holds input that no save button has stored yet. */
export function isScheduleFormDirty(input: ScheduleDirtyInput): boolean {
  if (!input.active) return false
  if (!input.savedDays) {
    return (
      !sameDays(input.newVersionDays, buildDefaultDays()) ||
      input.effectiveFrom !== input.defaultEffectiveFrom
    )
  }
  const correctionDirty =
    !sameDays(input.correctionDays, input.savedDays) || input.siteId !== input.savedSiteId
  const versionDirty =
    input.versionOpen &&
    (input.effectiveFrom !== '' || !sameDays(input.newVersionDays, input.savedDays))
  return correctionDirty || versionDirty
}

const BREAK_REQUIRED_AFTER_MINUTES = 360
const MIN_BREAK_MINUTES = 30

function toMinutes(time: string): number {
  const [hours, minutes] = time.split(':').map(Number)
  return hours * 60 + minutes
}

/** Weekdays with more than 6 h net work but less than 30 min break. */
export function weekdaysMissingBreak(days: ScheduleDayFormState[]): number[] {
  return days
    .filter(
      (day) =>
        day.isWorking &&
        day.startTime &&
        day.endTime &&
        toMinutes(day.endTime) - toMinutes(day.startTime) - day.breakMinutes > BREAK_REQUIRED_AFTER_MINUTES &&
        day.breakMinutes < MIN_BREAK_MINUTES,
    )
    .map((day) => day.weekday)
}

type ScheduleHistoryEntry = { id: string; effectiveFrom: string }

/** Versions after the current one have not started yet; they can still be edited and deleted. */
export function splitScheduleHistory<T extends ScheduleHistoryEntry>(
  history: T[],
  current: ScheduleHistoryEntry | null | undefined,
): { upcoming: T[]; previous: T[] } {
  const rest = history.filter((version) => version.id !== current?.id)
  if (!current) return { upcoming: rest, previous: [] }
  return {
    upcoming: rest.filter((version) => version.effectiveFrom > current.effectiveFrom),
    previous: rest.filter((version) => version.effectiveFrom < current.effectiveFrom),
  }
}

/** True when the ISO date lies more than `months` calendar months after `now` (a likely typo in the year). */
export function isMoreThanMonthsAhead(isoDate: string, months: number, now: Date = new Date()): boolean {
  const limit = new Date(now.getFullYear(), now.getMonth() + months, now.getDate())
  const pad = (value: number) => String(value).padStart(2, '0')
  return isoDate > `${limit.getFullYear()}-${pad(limit.getMonth() + 1)}-${pad(limit.getDate())}`
}
