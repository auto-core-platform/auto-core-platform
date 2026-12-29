import { buildDayWindow, getEffectiveHours } from './planner-hours'
import { formatLocalDate } from './planner-time'
import type { components } from '@/api/generated/openapi'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']

/** Quick durations in minutes; `day` runs until closing time. */
export const PLANNER_DURATION_PRESETS = [30, 60, 90, 120, 180, 240, 'day'] as const
export type PlannerDurationPreset = (typeof PLANNER_DURATION_PRESETS)[number]

/** End = start + minutes, or '' without a valid start. */
export function endAfterMinutes(startIso: string, minutes: number): string {
  const start = new Date(startIso)
  if (!startIso || Number.isNaN(start.getTime())) return ''
  return new Date(start.getTime() + minutes * 60_000).toISOString()
}

/** Closing time of the start's day; falls back to the start itself on a closed day. */
export function endAtDayClose(
  startIso: string,
  openings: WorkshopOpeningHour[],
  holidays: PlannerHoliday[],
  timezone: string,
): string {
  const start = new Date(startIso)
  if (!startIso || Number.isNaN(start.getTime())) return ''
  const date = formatLocalDate(start, timezone)
  const hours = getEffectiveHours(date, openings, holidays)
  if (hours.isClosed || !hours.openTime || !hours.closeTime) return ''
  return buildDayWindow(hours, timezone, date).end.toISOString()
}

export function endForPreset(
  preset: PlannerDurationPreset,
  startIso: string,
  openings: WorkshopOpeningHour[],
  holidays: PlannerHoliday[],
  timezone: string,
): string {
  return preset === 'day' ? endAtDayClose(startIso, openings, holidays, timezone) : endAfterMinutes(startIso, preset)
}

/** Which preset the current start/end pair equals, if any. */
export function activePreset(
  startIso: string,
  endIso: string,
  openings: WorkshopOpeningHour[],
  holidays: PlannerHoliday[],
  timezone: string,
): PlannerDurationPreset | null {
  if (!startIso || !endIso) return null
  return (
    PLANNER_DURATION_PRESETS.find((preset) => endForPreset(preset, startIso, openings, holidays, timezone) === endIso) ?? null
  )
}
