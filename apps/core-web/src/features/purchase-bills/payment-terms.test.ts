import { describe, expect, it } from 'vitest'
import { computeDueDate, computeSkonto, DEFAULT_PAYMENT_TERM_DAYS, skontoFromSnapshot } from './payment-terms'

describe('computeDueDate (AUT-1537)', () => {
  it('adds the vendor payment term to the invoice date, not to today', () => {
    expect(computeDueDate('2026-12-08', { payment_term_days: 30 })).toBe('2027-01-07')
    expect(computeDueDate('2026-12-08', { payment_term_days: 14 })).toBe('2026-12-22')
  })

  it('falls back to 30 days without terms', () => {
    expect(DEFAULT_PAYMENT_TERM_DAYS).toBe(30)
    expect(computeDueDate('2026-12-08', null)).toBe('2027-01-07')
    expect(computeDueDate('2026-12-08', { payment_term_days: null })).toBe('2027-01-07')
  })

  it('accepts a full ISO timestamp as invoice date', () => {
    expect(computeDueDate('2026-12-08T00:00:00', { payment_term_days: 10 })).toBe('2026-12-18')
  })
})

describe('computeSkonto (AUT-1537)', () => {
  const terms = { payment_term_days: 30, skonto_days: 14, skonto_percent: '2.00' }

  it('gives deadline, percent and amount of the gross total', () => {
    expect(computeSkonto('2026-12-08', terms, 1000)).toEqual({ deadline: '2026-12-22', percent: 2, amount: 20 })
  })

  it('rounds the amount to cents', () => {
    expect(computeSkonto('2026-12-08', { ...terms, skonto_percent: 1.5 }, 33.33)?.amount).toBe(0.5)
  })

  it('returns null without Skonto terms', () => {
    expect(computeSkonto('2026-12-08', null, 100)).toBeNull()
    expect(computeSkonto('2026-12-08', { payment_term_days: 30 }, 100)).toBeNull()
    expect(computeSkonto('2026-12-08', { ...terms, skonto_percent: '0' }, 100)).toBeNull()
  })
})

describe('skontoFromSnapshot (AUT-1537)', () => {
  const today = new Date(2026, 11, 10)
  const bill = {
    status: 'POSTED',
    skonto_deadline: '2026-12-22T00:00:00.000Z',
    skonto_percent: '2.00',
    total_amount: '1000.00',
  }

  it('offers the stored deadline, percent and amount of an open bill', () => {
    expect(skontoFromSnapshot(bill, today)).toEqual({ deadline: '2026-12-22', percent: 2, amount: 20 })
  })

  it('offers it on the deadline day itself', () => {
    expect(skontoFromSnapshot(bill, new Date(2026, 11, 22))).not.toBeNull()
  })

  it.each([
    ['past its deadline', bill, new Date(2026, 11, 23)],
    ['paid', { ...bill, status: 'PAID' }, today],
    ['saved before the snapshot existed', { ...bill, skonto_deadline: null, skonto_percent: null }, today],
  ])('offers nothing for a bill %s', (_label, value, now) => {
    expect(skontoFromSnapshot(value, now)).toBeNull()
  })
})
