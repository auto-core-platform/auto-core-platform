import { describe, expect, it } from 'vitest'

import type { WorkshopHoliday } from '@/api/workshop'
import { filterUpcomingHolidays } from './workshop-holiday-upcoming'

const holiday = (observedOn: string, repeatsAnnually = false): WorkshopHoliday =>
  ({ id: observedOn, name: observedOn, observedOn, repeatsAnnually }) as WorkshopHoliday

describe('workshop holiday upcoming filter', () => {
  const list = [holiday('2026-01-01'), holiday('2026-12-08'), holiday('2026-12-25')]

  it('hides past holidays and keeps today and later', () => {
    expect(filterUpcomingHolidays(list, '2026-12-08', false).map((h) => h.observedOn)).toEqual([
      '2026-12-08',
      '2026-12-25',
    ])
  })

  it('returns all holidays when past ones are shown', () => {
    expect(filterUpcomingHolidays(list, '2026-12-08', true)).toHaveLength(3)
  })

  it('returns an empty list when every holiday is past', () => {
    expect(filterUpcomingHolidays(list, '2027-01-01', false)).toEqual([])
  })

  it('keeps annually repeating holidays and orders them by next occurrence', () => {
    const annual = holiday('2025-12-24', true)
    const result = filterUpcomingHolidays([holiday('2026-12-25'), annual, holiday('2026-01-01')], '2026-12-13', false)
    expect(result.map((h) => h.observedOn)).toEqual(['2025-12-24', '2026-12-25'])
  })

  it('rolls annual holidays that already passed this year into next year', () => {
    const result = filterUpcomingHolidays(
      [holiday('2026-12-25'), holiday('2020-03-01', true)],
      '2026-12-13',
      false,
    )
    expect(result.map((h) => h.observedOn)).toEqual(['2026-12-25', '2020-03-01'])
  })
})
