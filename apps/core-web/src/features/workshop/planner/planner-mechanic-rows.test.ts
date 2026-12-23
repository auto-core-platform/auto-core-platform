import { describe, expect, it } from 'vitest'
import type { PlannerBooking } from '@/api/workshop'
import { buildMechanicRows, isMechanicAwayOn, mechanicInitials, plannedHours } from './planner-mechanic-rows'

const booking = (overrides: Partial<PlannerBooking>) =>
  ({ orderId: 'o1', occupancyKind: 'BOOKING', mechanicId: null, scheduledStartAt: '2026-12-07T08:00:00.000Z', scheduledEndAt: '2026-12-07T10:30:00.000Z', ...overrides }) as PlannerBooking

describe('planner mechanic rows', () => {
  it('builds initials', () => {
    expect(mechanicInitials('Lukas Hofer')).toBe('LH')
    expect(mechanicInitials('Anna Maria Huber')).toBe('AH')
    expect(mechanicInitials('Sepp')).toBe('SE')
    expect(mechanicInitials(null)).toBe('')
  })

  it('lists resource mechanics, then booking mechanics once; absences alone add no row', () => {
    const rows = buildMechanicRows(
      [{ id: 'm1', name: 'Lukas Hofer' }],
      [booking({ mechanicId: 'm1' }), booking({ mechanicId: 'm2', mechanicName: 'Eva Roth' }), booking({})],
    )
    expect(rows.map((row) => row.id)).toEqual(['m1', 'm2'])
  })

  it('detects absence on a date inside the leave', () => {
    const away = [{ employeeId: 'm3', name: 'F', startOn: '2026-12-07', endOn: '2026-12-08', leaveId: 'l1' }]
    expect(isMechanicAwayOn('m3', '2026-12-08', away)).toBe(true)
    expect(isMechanicAwayOn('m3', '2026-12-09', away)).toBe(false)
    expect(isMechanicAwayOn('m1', '2026-12-07', away)).toBe(false)
  })

  it('sums planned hours clipped to the day', () => {
    const day = Date.parse('2026-12-07T09:00:00.000Z')
    expect(plannedHours([booking({})], 'none', Date.parse('2026-12-07T00:00:00.000Z'), Date.parse('2026-12-08T00:00:00.000Z'))).toBe(2.5)
    expect(plannedHours([booking({ occupancyKind: 'UNSCHEDULED_ON_FLOOR' })], 'none', Date.parse('2026-12-07T00:00:00.000Z'), Date.parse('2026-12-08T00:00:00.000Z'))).toBe(0)
    expect(plannedHours([booking({})], 'none', day, Date.parse('2026-12-08T00:00:00.000Z'))).toBe(1.5)
  })

  it('gives each task mechanic their share of a split booking and adds their row (AUT-3748)', () => {
    const split = booking({
      mechanicId: 'm1',
      mechanicName: 'Lukas Hofer',
      mechanicShares: [
        { mechanicId: 'm1', mechanicName: 'Lukas Hofer', share: 0.6 },
        { mechanicId: 'm2', mechanicName: 'Florian Brandl', share: 0.4 },
      ],
    })
    const from = Date.parse('2026-12-07T00:00:00.000Z')
    const to = Date.parse('2026-12-08T00:00:00.000Z')
    expect(plannedHours([split], 'm1', from, to)).toBe(1.5)
    expect(plannedHours([split], 'm2', from, to)).toBe(1)
    expect(plannedHours([split], 'none', from, to)).toBe(0)
    expect(buildMechanicRows([], [split]).map((row) => row.name)).toEqual(['Lukas Hofer', 'Florian Brandl'])
  })
})
