import { describe, expect, it } from 'vitest'
import { getCampaignDueState } from './open-campaign-due'

describe('getCampaignDueState', () => {
  const now = new Date('2026-12-06T12:00:00Z')

  it('marks past dates as overdue with the day count', () => {
    expect(getCampaignDueState('2026-11-15', now)).toEqual({ kind: 'overdue', days: 21 })
  })

  it('counts days to a future date', () => {
    expect(getCampaignDueState('2027-03-31', now)).toEqual({ kind: 'upcoming', days: 115 })
  })

  it('uses the Vienna day, not UTC, around midnight', () => {
    const lateEveningUtc = new Date('2026-12-06T23:30:00Z') // already 07.12. in Vienna
    expect(getCampaignDueState('2026-12-07', lateEveningUtc)).toEqual({ kind: 'today', days: 0 })
    expect(getCampaignDueState('2026-12-06', lateEveningUtc)).toEqual({ kind: 'overdue', days: 1 })
  })

  it('returns null without a valid date', () => {
    expect(getCampaignDueState(null, now)).toBeNull()
    expect(getCampaignDueState('garbage', now)).toBeNull()
  })
})
