import { describe, expect, it } from 'vitest'

import { pendingPlannerWindows, pendingSpan } from './leave-pending-context'

const requests = [
  { startOn: '2026-12-29', endOn: '2026-12-31' },
  { startOn: '2026-12-28', endOn: '2026-12-30' },
  { startOn: '2027-01-12', endOn: '2027-01-13' },
]

describe('pending leave context', () => {
  it('spans all open requests with one date range', () => {
    expect(pendingSpan(requests)).toEqual({ from: '2026-12-28', to: '2027-01-13' })
  })

  it('shares one planner window between requests of the same week', () => {
    expect(pendingPlannerWindows(requests, 'UTC').map((window) => window.from.slice(0, 10))).toEqual([
      '2026-12-28',
      '2027-01-11',
    ])
  })
})
