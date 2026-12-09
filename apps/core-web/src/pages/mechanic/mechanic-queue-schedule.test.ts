import { describe, expect, it } from 'vitest'
import type { TFunction } from 'i18next'
import { formatQueueReadyBy, formatQueueSchedule } from './mechanic-queue-schedule'

const t = ((key: string, opts?: Record<string, string>) =>
  `${key.replace('mechanic.queue.schedule.', '')}${opts ? `:${Object.keys(opts).join(',')}` : ''}`) as unknown as TFunction<'workshop'>

const now = new Date(2026, 11, 6, 12, 0)
const at = (day: number, h: number) => new Date(2026, 11, day, h, 0).toISOString()
const base = { scheduledDate: null, orderScheduledStartAt: null, orderScheduledEndAt: null }

describe('formatQueueSchedule', () => {
  it('returns null without any date', () => {
    expect(formatQueueSchedule(base, t, now)).toBeNull()
  })

  it.each([
    ['order start today', { orderScheduledStartAt: at(6, 10) }, 'todayAt:time'],
    ['order start tomorrow', { orderScheduledStartAt: at(7, 10) }, 'tomorrowAt:time'],
    ['start yesterday, no end', { orderScheduledStartAt: at(5, 10) }, 'overdueYesterday'],
    ['start long ago, no end', { orderScheduledStartAt: at(1, 10) }, 'overdueSince:date'],
    ['task date today, no time', { scheduledDate: '2026-12-06' }, 'today'],
    ['task date tomorrow, no time', { scheduledDate: '2026-12-07' }, 'tomorrow'],
    ['task today, order start in the past', { scheduledDate: '2026-12-06', orderScheduledStartAt: at(4, 10) }, 'today'],
    ['task today, start earlier today, end ahead', { scheduledDate: '2026-12-06', orderScheduledStartAt: at(6, 8), orderScheduledEndAt: at(7, 16) }, 'todayAt:time'],
    ['start yesterday, end still ahead', { orderScheduledStartAt: at(5, 10), orderScheduledEndAt: at(7, 16) }, 'date:'],
    ['start yesterday, end passed', { orderScheduledStartAt: at(5, 10), orderScheduledEndAt: at(5, 16) }, 'overdueYesterday'],
  ])('%s', (_name, fields, expected) => {
    const label = formatQueueSchedule({ ...base, ...fields }, t, now)
    if (expected.startsWith('date:')) {
      expect(label).not.toMatch(/overdue|today|tomorrow/)
    } else {
      expect(label).toBe(expected)
    }
  })
})

describe('formatQueueReadyBy', () => {
  it('is null without end', () => {
    expect(formatQueueReadyBy(base, t, now)).toBeNull()
  })

  it.each([
    ['today', at(6, 16), 'readyByTime:time'],
    ['another day', at(8, 16), 'readyByDateTime:date,time'],
  ])('end %s', (_name, end, expected) => {
    expect(formatQueueReadyBy({ ...base, orderScheduledEndAt: end }, t, now)).toBe(expected)
  })
})
