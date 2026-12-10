import { describe, expect, it } from 'vitest'

import {
  defaultReservationUntil,
  formatReservationDay,
  isReservationExpired,
  reservedByName,
} from './stock-reservation'

const NOW = new Date(2026, 11, 9, 10, 0, 0)

describe('stock reservation helpers', () => {
  it('suggests three days from today', () => {
    expect(defaultReservationUntil(NOW)).toBe('2026-12-12')
  })

  it.each([
    { until: '2026-12-08', expected: true },
    { until: '2026-12-09', expected: false },
    { until: '2026-12-10T00:00:00.000Z', expected: false },
    { until: null, expected: false },
  ])('WHEN the validity is $until THEN expired is $expected', ({ until, expected }) => {
    expect(isReservationExpired({ stock_status: 'RESERVED', reserved_until: until }, NOW)).toBe(expected)
  })

  it('does not flag a vehicle that is not reserved', () => {
    expect(isReservationExpired({ stock_status: 'IN_STOCK', reserved_until: '2026-01-01' }, NOW)).toBe(false)
  })

  it('formats the day and the creator', () => {
    expect(formatReservationDay('2026-12-12T00:00:00.000Z')).toBe('12.12.2026')
    expect(reservedByName({ id: 'u', firstName: 'Anna', lastName: 'Admin', email: 'a@x.at' })).toBe('Anna Admin')
    expect(reservedByName({ id: 'u', firstName: null, lastName: null, email: 'a@x.at' })).toBe('a@x.at')
  })
})
