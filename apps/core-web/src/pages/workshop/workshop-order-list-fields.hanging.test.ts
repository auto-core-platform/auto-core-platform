import { describe, expect, it } from 'vitest'

import { isWorkshopPickupOverdue, workshopOrderDuration } from './workshop-order-list-fields'

const NOW = Date.parse('2026-12-23T12:00:00.000Z')
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

describe('workshopOrderDuration (AUT-4022)', () => {
  it.each([
    [ago(35), { unit: 'minutes', count: 35 }],
    [ago(18 * 60), { unit: 'hours', count: 18 }],
    [ago(49 * 60), { unit: 'days', count: 2 }],
    [ago(-10), { unit: 'minutes', count: 0 }],
  ])('since %s is %o', (since, expected) => {
    expect(workshopOrderDuration(since, NOW)).toEqual(expected)
  })
})

describe('isWorkshopPickupOverdue (AUT-4022)', () => {
  it('marks a passed promise of an open order only', () => {
    expect(isWorkshopPickupOverdue({ status: 'IN_PROGRESS', pickupPromisedAt: ago(1) }, NOW)).toBe(true)
    expect(isWorkshopPickupOverdue({ status: 'IN_PROGRESS', pickupPromisedAt: ago(-1) }, NOW)).toBe(false)
    expect(isWorkshopPickupOverdue({ status: 'COMPLETED', pickupPromisedAt: ago(60) }, NOW)).toBe(false)
    expect(isWorkshopPickupOverdue({ status: 'SCHEDULED', pickupPromisedAt: null }, NOW)).toBe(false)
  })
})
