import { describe, expect, it } from 'vitest'

import { loanerFleetEmptyState } from './loaner-fleet-empty'

describe('loaner fleet empty state (AUT-2453)', () => {
  it('offers no empty state when the fleet failed to load', () => {
    const t = ((key: string) => key) as never
    expect(loanerFleetEmptyState(t, true, {} as never)).toBeUndefined()
    expect(loanerFleetEmptyState(t, false, {} as never)?.message).toBe('loaner.empty')
  })
})
