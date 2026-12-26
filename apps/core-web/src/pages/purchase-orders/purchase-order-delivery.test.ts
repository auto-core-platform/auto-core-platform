import { describe, expect, it } from 'vitest'
import { deliveryDayOf, isPurchaseOrderOverdue } from './purchase-order-delivery'

const NOW = new Date('2026-12-09T10:00:00.000Z')

describe('purchase order delivery day', () => {
  it('WHEN the delivery day was yesterday and the order is sent THEN it is overdue', () => {
    expect(isPurchaseOrderOverdue({ status: 'SENT', expected_delivery_date: '2026-12-08T00:00:00.000Z' }, NOW)).toBe(true)
    expect(isPurchaseOrderOverdue({ status: 'PARTIAL', expected_delivery_date: '2026-12-08T00:00:00.000Z' }, NOW)).toBe(true)
  })

  it('WHEN the delivery day is today or later THEN it is not overdue', () => {
    expect(isPurchaseOrderOverdue({ status: 'SENT', expected_delivery_date: '2026-12-09T00:00:00.000Z' }, NOW)).toBe(false)
    expect(isPurchaseOrderOverdue({ status: 'SENT', expected_delivery_date: '2026-12-10T00:00:00.000Z' }, NOW)).toBe(false)
  })

  it('WHEN the order is a draft, completed or has no delivery day THEN it is never overdue', () => {
    expect(isPurchaseOrderOverdue({ status: 'DRAFT', expected_delivery_date: '2026-12-01T00:00:00.000Z' }, NOW)).toBe(false)
    expect(isPurchaseOrderOverdue({ status: 'COMPLETED', expected_delivery_date: '2026-12-01T00:00:00.000Z' }, NOW)).toBe(false)
    expect(isPurchaseOrderOverdue({ status: 'SENT', expected_delivery_date: null }, NOW)).toBe(false)
    expect(deliveryDayOf({ expected_delivery_date: null })).toBe('')
  })

  it.each([
    ['winter, first of the month', '2026-01-31T23:30:00.000Z', '2026-01-31', '2026-02-01'],
    ['summer, first of the month', '2026-06-30T22:30:00.000Z', '2026-06-30', '2026-07-01'],
  ])('WHEN it is 00:30 in %s THEN yesterday is overdue and today is not (AUT-4469)', (_name, at, yesterday, today) => {
    const overdue = (day: string) =>
      isPurchaseOrderOverdue({ status: 'SENT', expected_delivery_date: `${day}T00:00:00.000Z` }, new Date(at))
    expect(overdue(yesterday)).toBe(true)
    expect(overdue(today)).toBe(false)
  })
})
