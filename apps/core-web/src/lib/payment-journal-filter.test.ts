import { describe, expect, it } from 'vitest'
import { parsePaymentJournalFilter, paymentJournalFilterQuery, withPeriodEnd } from './payment-journal-filter'

describe('payment journal filter', () => {
  it('reads valid URL values and drops a period that runs backwards', () => {
    const parsed = parsePaymentJournalFilter(
      new URLSearchParams('from=2026-03-02&to=2026-03-05&dateBasis=value&method=CARD&siteId=nope'),
    )
    expect(paymentJournalFilterQuery(parsed).toString()).toBe('from=2026-03-02&to=2026-03-05&dateBasis=value&method=CARD')
    const backwards = parsePaymentJournalFilter(new URLSearchParams('from=2026-03-05&to=2026-03-02&method=GOLD'))
    expect(paymentJournalFilterQuery(backwards).toString()).toBe('')
  })

  it('moves the other end along so the period never runs backwards, and clearing goes back to today', () => {
    const shown = { from: '2026-03-10', to: '2026-03-10' }
    expect(withPeriodEnd({}, shown, 'from', '2026-03-01')).toEqual({ from: '2026-03-01', to: '2026-03-10' })
    expect(withPeriodEnd({}, shown, 'to', '2026-03-01')).toEqual({ from: '2026-03-01', to: '2026-03-01' })
    expect(withPeriodEnd({}, shown, 'from', '2026-03-20')).toEqual({ from: '2026-03-20', to: '2026-03-20' })
    expect(withPeriodEnd({ from: '2026-03-01', method: 'CASH' }, shown, 'from', '')).toEqual({ method: 'CASH' })
  })
})
