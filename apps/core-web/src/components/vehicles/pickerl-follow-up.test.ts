import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { buildPickerlDueQueryParams, mapPickerlDueRow } from './pickerl-due-columns'
import { followUpInDays, useFollowUpDraft } from './pickerl-follow-up'

describe('followUpInDays', () => {
  it('returns the Vienna calendar day offset from today', () => {
    const now = new Date('2026-12-09T09:00:00Z')
    expect(followUpInDays(0, now)).toBe('2026-12-09')
    expect(followUpInDays(1, now)).toBe('2026-12-10')
    expect(followUpInDays(7, now)).toBe('2026-12-16')
  })

  it('uses the Vienna day after UTC midnight', () => {
    expect(followUpInDays(1, new Date('2026-12-09T23:30:00Z'))).toBe('2026-12-11')
  })

  it('rolls over month and year ends', () => {
    expect(followUpInDays(7, new Date('2026-12-28T09:00:00Z'))).toBe('2027-01-04')
  })
})

describe('useFollowUpDraft before the history has loaded', () => {
  it('does not treat clearing a picked day as removing the open follow-up', () => {
    const open = followUpInDays(5)
    const { result, rerender } = renderHook(
      ({ history }: { history?: { open_follow_up_on: string | null } }) => useFollowUpDraft(history),
      { initialProps: {} },
    )
    act(() => result.current.setFollowUpOn(followUpInDays(1)))
    act(() => result.current.setFollowUpOn(''))
    rerender({ history: { open_follow_up_on: open } })

    expect(result.current.followUpOn).toBe(open)
    expect(result.current.fields.follow_up_on).toBeUndefined()
  })
})

describe('pickerl follow-up list params and rows', () => {
  it('sends followUp=due only for the due filter', () => {
    expect(buildPickerlDueQueryParams({}, [{ id: 'followUp', value: 'due' }]).followUp).toBe('due')
    expect(buildPickerlDueQueryParams({}, [{ id: 'followUp', value: 'other' }]).followUp).toBeUndefined()
    expect(buildPickerlDueQueryParams({}, []).followUp).toBeUndefined()
  })

  it('sends phoneConsent only for yes or no (AUT-1819)', () => {
    expect(buildPickerlDueQueryParams({}, [{ id: 'phoneConsent', value: 'yes' }]).phoneConsent).toBe('yes')
    expect(buildPickerlDueQueryParams({}, [{ id: 'phoneConsent', value: 'no' }]).phoneConsent).toBe('no')
    expect(buildPickerlDueQueryParams({}, [{ id: 'phoneConsent', value: 'other' }]).phoneConsent).toBeUndefined()
    expect(buildPickerlDueQueryParams({}, []).phoneConsent).toBeUndefined()
  })

  it('maps note and follow-up day, null when absent', () => {
    const vehicle = { id: 'v', make: 'A', model: 'B', last_contact_note: 'Rückruf', follow_up_on: '2026-12-15' }
    expect(mapPickerlDueRow(vehicle as never, '—')).toMatchObject({ lastContactNote: 'Rückruf', followUpOn: '2026-12-15' })
    expect(mapPickerlDueRow({ id: 'v', make: 'A', model: 'B' } as never, '—')).toMatchObject({ lastContactNote: null, followUpOn: null })
  })
})
