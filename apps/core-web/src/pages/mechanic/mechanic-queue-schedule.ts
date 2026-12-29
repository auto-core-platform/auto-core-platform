import type { TFunction } from 'i18next'
import { formatDateShort, formatTimeInZone, resolvedSystemTimeZone } from '@/lib/format'
import type { MechanicQueueItem } from '@/api/mechanic'

type ScheduleFields = Pick<
  MechanicQueueItem,
  'scheduledDate' | 'orderScheduledStartAt' | 'orderScheduledEndAt' | 'pickupPromisedAt'
>

function dayKey(date: Date): number {
  return Math.floor(new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() / 86_400_000)
}

/** Whole local calendar days from `now` to `target` (negative = past). */
function dayDiff(target: Date, now: Date): number {
  return dayKey(target) - dayKey(now)
}

function parseDateOnly(value: string): Date {
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y, m - 1, d)
}

type Translate = TFunction<'workshop'>

/** Overdue label once the relevant end (promised pickup, else appointment end, else the day) has passed; null otherwise. */
function overdueLabel(day: Date, end: Date | null, now: Date, t: Translate, zone: string): string | null {
  const diff = dayDiff(day, now)
  const endPassed = end ? end.getTime() < now.getTime() : diff < 0
  if (!endPassed || diff >= 0) return null
  if (diff === -1) return t('mechanic.queue.schedule.overdueYesterday')
  return t('mechanic.queue.schedule.overdueSince', { date: formatDateShort(day.toISOString(), { timeZone: zone }) })
}

/** "Heute 10:00", "Morgen 08:00", else date and time. */
export function relativeDayLabel(day: Date, time: string | null, now: Date, t: Translate, zone: string): string {
  const diff = dayDiff(day, now)
  if (diff === 0) return time ? t('mechanic.queue.schedule.todayAt', { time }) : t('mechanic.queue.schedule.today')
  if (diff === 1) return time ? t('mechanic.queue.schedule.tomorrowAt', { time }) : t('mechanic.queue.schedule.tomorrow')
  const date = formatDateShort(day.toISOString(), { timeZone: zone })
  return time ? t('mechanic.queue.schedule.dateAt', { date, time }) : date
}

/**
 * Relative label: "Heute 10:00", "Morgen", "Überfällig seit gestern". The day is the task's own date (order start
 * as fallback); the order start only adds a time on that same day. Overdue means the relevant end has passed.
 */
export function formatQueueSchedule(item: ScheduleFields, t: Translate, now: Date = new Date()): string | null {
  const zone = resolvedSystemTimeZone()
  const start = item.orderScheduledStartAt ? new Date(item.orderScheduledStartAt) : null
  const day = item.scheduledDate ? parseDateOnly(item.scheduledDate) : start
  if (!day) return null
  const deadline = item.pickupPromisedAt ?? item.orderScheduledEndAt
  const end = deadline ? new Date(deadline) : null
  const overdue = overdueLabel(day, end, now, t, zone)
  if (overdue) return overdue
  const sameDay = start !== null && dayDiff(start, now) === dayDiff(day, now)
  return relativeDayLabel(day, sameDay ? formatTimeInZone(item.orderScheduledStartAt, zone) : null, now, t, zone)
}

/**
 * True when "Fertig bis" is overdue: a passed pickup promise, or an appointment end that passed today (earlier
 * appointment days are covered by the schedule label).
 */
export function isQueueReadyByOverdue(item: ScheduleFields, now: Date = new Date()): boolean {
  const deadline = item.pickupPromisedAt ?? item.orderScheduledEndAt
  if (!deadline) return false
  const end = new Date(deadline)
  if (end.getTime() >= now.getTime()) return false
  return Boolean(item.pickupPromisedAt) || dayDiff(end, now) === 0
}

/**
 * "Fertig bis 16:00" from the promised pickup, else the appointment end (date added when not today);
 * "– überfällig" once it has passed.
 */
export function formatQueueReadyBy(item: ScheduleFields, t: Translate, now: Date = new Date()): string | null {
  const deadline = item.pickupPromisedAt ?? item.orderScheduledEndAt
  if (!deadline) return null
  const zone = resolvedSystemTimeZone()
  const end = new Date(deadline)
  const time = formatTimeInZone(deadline, zone)
  if (!time) return null
  const overdue = isQueueReadyByOverdue(item, now)
  if (dayDiff(end, now) === 0) {
    return overdue ? t('mechanic.queue.schedule.readyByTimeOverdue', { time }) : t('mechanic.queue.schedule.readyByTime', { time })
  }
  const date = formatDateShort(end.toISOString(), { timeZone: zone })
  return overdue
    ? t('mechanic.queue.schedule.readyByDateTimeOverdue', { date, time })
    : t('mechanic.queue.schedule.readyByDateTime', { date, time })
}
