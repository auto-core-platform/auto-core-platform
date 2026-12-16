import { describe, expect, it } from 'vitest'
import type { LoanerBooking, LoanerVehicle } from '@/api/loaner-vehicles'
import { formatOverdueDuration } from './components/loaner-overdue'
import { buildFleetRows } from './loaner-fleet-rows'

const NOW = new Date('2026-12-06T18:00:00.000Z')
const t = ((key: string, o?: { count?: number }) => (o?.count === undefined ? key : `${key}:${o.count}`)) as never
const vehicle = { id: 'v1', displayName: 'Polo', dailyRateCents: null, active: true, status: 'AVAILABLE', vehicle: null } as unknown as LoanerVehicle
const loan = (plannedTo: string) =>
  ({ id: 'b1', loanerVehicleId: 'v1', status: 'HANDED_OVER', plannedFrom: '2026-12-01T00:00:00.000Z', plannedTo }) as LoanerBooking

describe('buildFleetRows overdue label', () => {
  it.each(['2026-12-05T21:00:00.000Z', '2026-12-05T17:00:00.000Z', '2026-12-01T18:00:00.000Z'])(
    'equals the panel text for plannedTo %s',
    (plannedTo) => {
      const [row] = buildFleetRows([vehicle], [loan(plannedTo)], t, NOW)
      expect(row.overdueLabel).toBe(formatOverdueDuration(t, plannedTo, NOW))
    },
  )

  it('shows hours (not 1 day) for 21 h and no label when not overdue', () => {
    expect(buildFleetRows([vehicle], [loan('2026-12-05T21:00:00.000Z')], t, NOW)[0].overdueLabel).toBe('loaner.overdueFor_hours:21')
    expect(buildFleetRows([vehicle], [loan('2026-12-07T21:00:00.000Z')], t, NOW)[0].overdueLabel).toBe('')
  })
})
