import { describe, expect, it } from 'vitest'
import { getPurchaseBillDueState } from './purchase-bill-due'

const bill = (overrides: Partial<Parameters<typeof getPurchaseBillDueState>[0]> = {}) => ({
  status: 'POSTED' as const,
  due_date: '2026-12-01',
  open_amount: '100.00',
  ...overrides,
})
// 06.12.2026 noon Vienna
const NOW = new Date('2026-12-06T11:00:00Z')

describe('getPurchaseBillDueState', () => {
  it('counts overdue days for a posted unpaid bill', () => {
    expect(getPurchaseBillDueState(bill(), NOW)).toEqual({ kind: 'overdue', days: 5 })
  })

  it('flags bills due within a week as due soon, today as 0 days', () => {
    expect(getPurchaseBillDueState(bill({ due_date: '2026-12-08' }), NOW)).toEqual({ kind: 'dueSoon', days: 2 })
    expect(getPurchaseBillDueState(bill({ due_date: '2026-12-06' }), NOW)).toEqual({ kind: 'dueSoon', days: 0 })
    expect(getPurchaseBillDueState(bill({ due_date: '2026-12-20' }), NOW)).toBeNull()
  })

  it('never marks drafts, paid bills or bills without open amount', () => {
    expect(getPurchaseBillDueState(bill({ status: 'DRAFT' }), NOW)).toBeNull()
    expect(getPurchaseBillDueState(bill({ status: 'PAID', open_amount: '0.00' }), NOW)).toBeNull()
    expect(getPurchaseBillDueState(bill({ open_amount: '0.00' }), NOW)).toBeNull()
  })

  it('uses the Vienna calendar day across the UTC midnight boundary', () => {
    // 23:30 UTC on 05.12. is already 06.12. 00:30 in Vienna
    const lateUtc = new Date('2026-12-05T23:30:00Z')
    expect(getPurchaseBillDueState(bill({ due_date: '2026-12-05' }), lateUtc)).toEqual({ kind: 'overdue', days: 1 })
    // summer time: 22:30 UTC on 05.07. is 00:30 on 06.07. in Vienna
    expect(getPurchaseBillDueState(bill({ due_date: '2026-07-06' }), new Date('2026-07-05T22:30:00Z'))).toEqual({ kind: 'dueSoon', days: 0 })
  })

  it('returns null for an unparsable due date', () => {
    expect(getPurchaseBillDueState(bill({ due_date: '' }), NOW)).toBeNull()
  })
})
