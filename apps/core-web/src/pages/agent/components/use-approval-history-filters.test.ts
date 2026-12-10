import { describe, expect, it } from 'vitest'
import {
  hasActiveHistoryFilters,
  parseHistoryFilters,
  periodStartIso,
  toProposalFilters,
} from './use-approval-history-filters'

describe('approval history filters (AUT-1246)', () => {
  it('parses search, status and period from the URL', () => {
    const state = parseHistoryFilters(
      new URLSearchParams('view=all&q=WO-2026-0001&status=REJECTED&period=7d'),
    )
    expect(state).toEqual({ showAll: true, q: 'WO-2026-0001', status: 'REJECTED', period: '7d' })
  })

  it('ignores unknown status and period values', () => {
    const state = parseHistoryFilters(new URLSearchParams('status=DROP&period=1y'))
    expect(state).toEqual({ showAll: false, q: '', status: null, period: null })
  })

  it('builds API filters and omits empty values', () => {
    const now = new Date(2026, 11, 7, 15, 30)
    expect(toProposalFilters({ showAll: true, q: '  ', status: null, period: null }, now)).toEqual({
      limit: 100,
    })
    expect(
      toProposalFilters({ showAll: true, q: ' WO-2026-0001 ', status: 'REJECTED', period: 'today' }, now),
    ).toEqual({
      limit: 100,
      status: 'REJECTED',
      q: 'WO-2026-0001',
      created_from: new Date(2026, 11, 7).toISOString(),
    })
  })

  it('starts the 7 day period at local midnight seven days back', () => {
    expect(periodStartIso('7d', new Date(2026, 11, 7, 23, 59))).toBe(new Date(2026, 11, 0).toISOString())
  })

  it('detects active filters', () => {
    expect(hasActiveHistoryFilters({ showAll: true, q: '', status: null, period: null })).toBe(false)
    expect(hasActiveHistoryFilters({ showAll: true, q: 'x', status: null, period: null })).toBe(true)
  })
})
