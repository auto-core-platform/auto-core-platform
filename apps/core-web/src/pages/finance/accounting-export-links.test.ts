import { describe, expect, it } from 'vitest'
import { buildAccountingExportReadinessLink, withDefaultPeriod } from './accounting-export-links'

describe('buildAccountingExportReadinessLink (AUT-2877)', () => {
  const scope = { legalEntityId: 'le-1', dateFrom: '2026-11-01', dateTo: '2026-11-30' }

  it('adds the reason filter only when given', () => {
    const withReason = new URL(buildAccountingExportReadinessLink(scope, 'PURCHASE_PROFILE_UNSUPPORTED'), 'http://x')
    expect(withReason.searchParams.get('reason')).toBe('PURCHASE_PROFILE_UNSUPPORTED')
    expect(withReason.searchParams.get('legalEntityId')).toBe('le-1')

    const without = new URL(buildAccountingExportReadinessLink(scope), 'http://x')
    expect(without.searchParams.has('reason')).toBe(false)
  })
})

describe('withDefaultPeriod (AUT-2892)', () => {
  const today = new Date(2027, 0, 5)

  it('takes the previous month only when the scope names no period', () => {
    expect(withDefaultPeriod({ legalEntityId: 'le-1', dateFrom: '', dateTo: '' }, today)).toEqual({
      legalEntityId: 'le-1',
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31',
    })
    const half = { legalEntityId: 'le-1', dateFrom: '2026-11-01', dateTo: '' }
    expect(withDefaultPeriod(half, today)).toBe(half)
  })
})
