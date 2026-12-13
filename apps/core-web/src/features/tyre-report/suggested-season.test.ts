import { describe, expect, it } from 'vitest'
import type { TyreSet } from '@/api/tyre-storage'
import { calendarSeason, pickSuggestedSeason } from './suggested-season'

const set = (status: TyreSet['status'], season: TyreSet['season']) => ({ status, season }) as TyreSet
const summerDay = new Date(2026, 6, 1)

describe('pickSuggestedSeason', () => {
  it('prefers the set mounted on the vehicle over the last measurement', () => {
    const sets = [set('IN_STORAGE', 'SUMMER'), set('ON_VEHICLE', 'WINTER')]
    expect(pickSuggestedSeason({ sets, lastSeason: 'SUMMER', now: summerDay })).toBe('WINTER')
  })

  it('falls back to the last measurement, then to the time of year', () => {
    expect(pickSuggestedSeason({ sets: [set('IN_STORAGE', 'WINTER')], lastSeason: 'ALL_SEASON', now: summerDay })).toBe('ALL_SEASON')
    expect(pickSuggestedSeason({ sets: [], now: summerDay })).toBe('SUMMER')
    expect(pickSuggestedSeason({ sets: [], now: new Date(2026, 11, 1) })).toBe('WINTER')
  })

  it('treats October to March as winter', () => {
    expect([0, 2, 9, 11].map((month) => calendarSeason(new Date(2026, month, 15)))).toEqual(['WINTER', 'WINTER', 'WINTER', 'WINTER'])
    expect([3, 6, 8].map((month) => calendarSeason(new Date(2026, month, 15)))).toEqual(['SUMMER', 'SUMMER', 'SUMMER'])
  })
})
