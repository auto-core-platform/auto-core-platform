import { describe, expect, it } from 'vitest'

import type { WorkshopHoliday } from '@/api/workshop'
import { filterUpcomingHolidays } from './workshop-holiday-upcoming'

const holiday = (observedOn: string): WorkshopHoliday =>
  ({ id: observedOn, name: observedOn, observedOn }) as WorkshopHoliday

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
})
