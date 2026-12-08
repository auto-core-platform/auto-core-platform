import type { TFunction } from 'i18next'
import { formatDateShort, formatTimeInZone, resolvedSystemTimeZone } from '@/lib/format'
import type { MechanicQueueItem } from '@/api/mechanic'

type ScheduleFields = Pick<
  MechanicQueueItem,
  'scheduledDate' | 'orderScheduledStartAt' | 'orderScheduledEndAt'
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

/** Relative appointment label: "Heute 10:00", "Morgen", "Überfällig seit gestern". */
export function formatQueueSchedule(item: ScheduleFields, t: TFunction<'workshop'>, now: Date = new Date()): string | null {
  const zone = resolvedSystemTimeZone()
  const start = item.orderScheduledStartAt ? new Date(item.orderScheduledStartAt) : null
  const target = start ?? (item.scheduledDate ? parseDateOnly(item.scheduledDate) : null)
  if (!target) return null
  const time = start ? formatTimeInZone(item.orderScheduledStartAt, zone) : null
  const diff = dayDiff(target, now)
  const date = formatDateShort(target.toISOString())
  if (diff < -1) return t('mechanic.queue.schedule.overdueSince', { date })
  if (diff === -1) return t('mechanic.queue.schedule.overdueYesterday')
  if (diff === 0) return time ? t('mechanic.queue.schedule.todayAt', { time }) : t('mechanic.queue.schedule.today')
  if (diff === 1) return time ? t('mechanic.queue.schedule.tomorrowAt', { time }) : t('mechanic.queue.schedule.tomorrow')
  return time ? t('mechanic.queue.schedule.dateAt', { date, time }) : date
}

/** "Fertig bis 16:00" (time only when the promised end is today). */
export function formatQueueReadyBy(item: ScheduleFields, t: TFunction<'workshop'>, now: Date = new Date()): string | null {
  if (!item.orderScheduledEndAt) return null
  const end = new Date(item.orderScheduledEndAt)
  const time = formatTimeInZone(item.orderScheduledEndAt, resolvedSystemTimeZone())
  if (!time) return null
  if (dayDiff(end, now) === 0) return t('mechanic.queue.schedule.readyByTime', { time })
  return t('mechanic.queue.schedule.readyByDateTime', { date: formatDateShort(end.toISOString()), time })
}
