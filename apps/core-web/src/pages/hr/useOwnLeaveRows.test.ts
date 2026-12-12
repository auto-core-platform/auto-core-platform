import { describe, expect, it } from 'vitest'
import type { LeaveRequest } from '@/api/hr'
import { registerGermanUiForTests } from '@/test/german-ui'
import { matchesLeaveSearch, sortLeaveRows } from './useOwnLeaveRows'

registerGermanUiForTests()

const row = (over: Partial<LeaveRequest>): LeaveRequest =>
  ({ startOn: '2026-12-14', endOn: '2026-12-18', status: 'BOOKED', note: 'Reise', minutesCharged: 2550, ...over }) as LeaveRequest

describe('matchesLeaveSearch (AUT-1428)', () => {
  it.each(['Gebucht', '14.12.', '12.2026', 'reise'])('finds the booking by displayed value %s', (term) => {
    expect(matchesLeaveSearch(row({}), term)).toBe(true)
  })

  it('finds a cancelled booking by "Storniert"', () => {
    expect(matchesLeaveSearch(row({ status: 'CANCELLED' }), 'Storniert')).toBe(true)
  })

  it.each(['BOOKED', '2026-12-14', '2550'])('no longer matches raw value %s', (term) => {
    expect(matchesLeaveSearch(row({}), term)).toBe(false)
  })
})

describe('sortLeaveRows (AUT-1428)', () => {
  it('sorts the status by translated text', () => {
    const rows = [row({ status: 'CANCELLED' }), row({ status: 'BOOKED' })]
    expect(sortLeaveRows(rows, 'status').map((r) => r.status)).toEqual(['BOOKED', 'CANCELLED'])
  })
})
