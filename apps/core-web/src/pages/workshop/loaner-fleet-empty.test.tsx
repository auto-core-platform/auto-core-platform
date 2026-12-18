import { describe, expect, it } from 'vitest'

import { loanerFleetEmptyState, showLoanerAvailability } from './loaner-fleet-empty'

describe('loaner fleet empty state (AUT-2453)', () => {
  it('hides the availability card only for a fleet that loaded empty', () => {
    expect(showLoanerAvailability({ loading: false, error: false, rowCount: 0 })).toBe(false)
    expect(showLoanerAvailability({ loading: true, error: false, rowCount: 0 })).toBe(true)
    expect(showLoanerAvailability({ loading: false, error: true, rowCount: 0 })).toBe(true)
    expect(showLoanerAvailability({ loading: false, error: false, rowCount: 2 })).toBe(true)
  })

  it('offers no empty state when the fleet failed to load', () => {
    const t = ((key: string) => key) as never
    expect(loanerFleetEmptyState(t, true, {} as never)).toBeUndefined()
    expect(loanerFleetEmptyState(t, false, {} as never)?.message).toBe('loaner.empty')
  })
})
