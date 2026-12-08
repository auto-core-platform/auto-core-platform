import { describe, expect, it } from 'vitest'
import type { TFunction } from 'i18next'
import { formatQueueReadyBy, formatQueueSchedule } from './mechanic-queue-schedule'

const t = ((key: string, opts?: Record<string, string>) =>
  `${key.replace('mechanic.queue.schedule.', '')}${opts ? ':' + Object.values(opts).join('|') : ''}`) as unknown as TFunction<'workshop'>

const now = new Date(2026, 11, 6, 9, 0)
const at = (day: number, h: number) => new Date(2026, 11, day, h, 0).toISOString()
const base = { scheduledDate: null, orderScheduledStartAt: null, orderScheduledEndAt: null }

describe('formatQueueSchedule', () => {
  it('returns null without any date', () => {
    expect(formatQueueSchedule(base, t, now)).toBeNull()
  })
  it('shows today with time', () => {
    expect(formatQueueSchedule({ ...base, orderScheduledStartAt: at(6, 10) }, t, now)).toMatch(/^todayAt:\d{2}:\d{2}$/)
  })
  it('shows tomorrow, yesterday and older overdue', () => {
    expect(formatQueueSchedule({ ...base, orderScheduledStartAt: at(7, 10) }, t, now)).toMatch(/^tomorrowAt/)
    expect(formatQueueSchedule({ ...base, orderScheduledStartAt: at(5, 10) }, t, now)).toBe('overdueYesterday')
    expect(formatQueueSchedule({ ...base, orderScheduledStartAt: at(1, 10) }, t, now)).toMatch(/^overdueSince/)
  })
  it('falls back to the task date without time', () => {
    expect(formatQueueSchedule({ ...base, scheduledDate: '2026-12-06' }, t, now)).toBe('today')
    expect(formatQueueSchedule({ ...base, scheduledDate: '2026-12-07' }, t, now)).toBe('tomorrow')
  })
})

describe('formatQueueReadyBy', () => {
  it('is null without end', () => {
    expect(formatQueueReadyBy(base, t, now)).toBeNull()
  })
  it('shows time only for today, date+time otherwise', () => {
    expect(formatQueueReadyBy({ ...base, orderScheduledEndAt: at(6, 16) }, t, now)).toMatch(/^readyByTime/)
    expect(formatQueueReadyBy({ ...base, orderScheduledEndAt: at(8, 16) }, t, now)).toMatch(/^readyByDateTime/)
  })
})
