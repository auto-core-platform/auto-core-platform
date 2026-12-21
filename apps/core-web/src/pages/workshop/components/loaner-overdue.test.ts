import { describe, expect, it } from 'vitest'
import type { LoanerBooking } from '@/api/loaner-vehicles'
import { formatOverdueDuration, getLoanerVehicleLabel, getOverdueDuration } from './loaner-overdue'

const NOW = new Date('2026-12-06T18:00:00.000Z')

describe('getOverdueDuration', () => {
  it('counts whole days from 24 hours on', () => {
    expect(getOverdueDuration('2026-12-05T16:00:00.000Z', NOW)).toEqual({ unit: 'days', count: 1 })
    expect(getOverdueDuration('2026-12-01T18:00:00.000Z', NOW)).toEqual({ unit: 'days', count: 5 })
  })

  it('counts hours below one day, at least one', () => {
    expect(getOverdueDuration('2026-12-06T13:30:00.000Z', NOW)).toEqual({ unit: 'hours', count: 4 })
    expect(getOverdueDuration('2026-12-06T17:59:00.000Z', NOW)).toEqual({ unit: 'hours', count: 1 })
  })
})

describe('getOverdueDuration boundaries', () => {
  it('switches from hours to days exactly at 24:00 h', () => {
    expect(getOverdueDuration('2026-12-05T18:01:00.000Z', NOW)).toEqual({ unit: 'hours', count: 23 })
    expect(getOverdueDuration('2026-12-05T18:00:00.000Z', NOW)).toEqual({ unit: 'days', count: 1 })
  })
})

describe('formatOverdueDuration', () => {
  const t = ((key: string, o: { count: number }) => `${key}:${o.count}`) as never
  it('uses the shared overdueFor_* keys for hours and days', () => {
    expect(formatOverdueDuration(t, '2026-12-05T21:00:00.000Z', NOW)).toBe('loaner.overdueFor_hours:21')
    expect(formatOverdueDuration(t, '2026-12-05T17:00:00.000Z', NOW)).toBe('loaner.overdueFor_days:1')
  })
})

describe('getLoanerVehicleLabel', () => {
  const base = { loanerVehicle: { id: 'l1', siteId: 's1', displayName: 'Ersatz 1', vehicle: null } } as LoanerBooking

  it('joins plate with make and model', () => {
    const booking = {
      ...base,
      loanerVehicle: {
        ...base.loanerVehicle!,
        vehicle: { make: 'VW', model: 'Polo', year: 2020, plate: 'W-ERS1UA', vin: null },
      },
    } as LoanerBooking
    expect(getLoanerVehicleLabel(booking)).toBe('W-ERS1UA · VW Polo')
  })

  it('falls back to the display name without vehicle data', () => {
    expect(getLoanerVehicleLabel(base)).toBe('Ersatz 1')
  })
})
