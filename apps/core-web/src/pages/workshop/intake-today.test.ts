import { describe, expect, it } from 'vitest'
import { plannerBooking } from '@/test/planner-booking.fixture'
import {
  buildIntakeTodayRows,
  buildOverdueIntakeRows,
  filterIntakeTodayRows,
  hasHiddenIntakeAppointments,
  intakeAppointments,
} from './intake-today'

const NOW = Date.parse('2026-12-10T07:30:00Z') // 08:30 in Vienna
const RANGE = { fromMs: Date.parse('2026-12-09T23:00:00Z'), toMs: Date.parse('2026-12-10T23:00:00Z') }
const TZ = 'Europe/Vienna'

function at(id: string, startIso: string, overrides: Parameters<typeof plannerBooking>[3] = {}) {
  return plannerBooking(id, '00:00', '01:00', { scheduledStartAt: startIso, scheduledEndAt: startIso, ...overrides })
}

describe('buildIntakeTodayRows', () => {
  it('sorts by start time and shows the time in the site zone', () => {
    const rows = buildIntakeTodayRows(
      [at('late', '2026-12-10T13:00:00Z'), at('early', '2026-12-10T08:00:00Z')],
      NOW,
      TZ,
      RANGE,
    )
    expect(rows.map((row) => [row.orderId, row.time])).toEqual([['early', '09:00'], ['late', '14:00']])
  })

  it('marks open appointments after their start time as overdue, earlier ones as expected', () => {
    const rows = buildIntakeTodayRows(
      [at('past', '2026-12-10T06:00:00Z'), at('future', '2026-12-10T10:00:00Z')],
      NOW,
      TZ,
      RANGE,
    )
    expect(rows.map((row) => row.state)).toEqual(['overdue', 'expected'])
  })

  it('marks orders past SCHEDULED as accepted, even after their start time', () => {
    const rows = buildIntakeTodayRows([at('a', '2026-12-10T06:00:00Z', { status: 'INTAKE' })], NOW, TZ, RANGE)
    expect(rows[0]?.state).toBe('accepted')
  })

  it('keeps an overdue running order planned today, but not one that ended on an earlier day', () => {
    const today = at('today', '2026-12-10T05:00:00Z', { status: 'IN_PROGRESS', occupancyKind: 'OVERDUE_ON_FLOOR', overdueSince: '2026-12-10T06:00:00Z' })
    const older = at('older', '2026-12-10T05:00:00Z', { status: 'IN_PROGRESS', occupancyKind: 'OVERDUE_ON_FLOOR', overdueSince: '2026-12-08T10:00:00Z' })
    const rows = buildIntakeTodayRows([today, older], NOW, TZ, RANGE)
    expect(rows.map((row) => [row.orderId, row.state])).toEqual([['today', 'accepted']])
  })

  it('skips floor occupancy and bookings that started on another day', () => {
    const rows = buildIntakeTodayRows(
      [
        at('floor', '2026-12-10T08:00:00Z', { occupancyKind: 'UNSCHEDULED_ON_FLOOR' }),
        at('yesterday', '2026-12-09T22:00:00Z', { status: 'INTAKE' }),
        at('tomorrow', '2026-12-10T23:00:00Z'),
        at('today', '2026-12-09T23:00:00Z'),
      ],
      NOW,
      TZ,
      RANGE,
    )
    expect(rows.map((row) => row.orderId)).toEqual(['today'])
  })

  it('tolerates a missing customer or plate', () => {
    const rows = buildIntakeTodayRows(
      [at('bare', '2026-12-10T08:00:00Z', { customer: null, vehicle: { id: 'v2', make: 'VW', model: 'Golf', year: 2019 } })],
      NOW,
      TZ,
      RANGE,
    )
    expect(rows[0]).toMatchObject({ customerId: null, customerName: '', plate: '' })
  })
})

describe('filterIntakeTodayRows', () => {
  const rows = buildIntakeTodayRows(
    [
      at('a', '2026-12-10T08:00:00Z', {
        orderNumber: 'WO-1',
        customer: { id: 'c1', displayName: 'Anna Muster' },
        vehicle: { id: 'v1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'W-123' },
      }),
      at('b', '2026-12-10T09:00:00Z', {
        orderNumber: 'WO-2',
        customer: { id: 'c2', displayName: 'Bernd Beispiel' },
        vehicle: { id: 'v2', make: 'VW', model: 'Golf', year: 2019, plate: 'G-999' },
      }),
    ],
    NOW,
    TZ,
    RANGE,
  )

  it('keeps everything for an empty search', () => {
    expect(filterIntakeTodayRows(rows, '  ')).toHaveLength(2)
  })

  it.each([['anna', 'a'], ['g-999', 'b'], ['golf', 'b'], ['wo-2', 'b']])('filters by %s', (term, id) => {
    expect(filterIntakeTodayRows(rows, term).map((row) => row.orderId)).toEqual([id])
  })
})

describe('buildOverdueIntakeRows (AUT-2626)', () => {
  it('lists open appointments of earlier days, oldest first, with their date', () => {
    const rows = buildOverdueIntakeRows(
      [at('yesterday', '2026-12-09T08:00:00Z'), at('older', '2026-12-07T08:00:00Z'), at('today', '2026-12-10T08:00:00Z')],
      NOW,
      TZ,
      RANGE.fromMs,
    )
    expect(rows.map((row) => [row.orderId, row.date, row.state])).toEqual([
      ['older', '07.12.2026', 'overdue'],
      ['yesterday', '09.12.2026', 'overdue'],
    ])
  })

  it('never lists an appointment that is already accepted or only occupies the floor', () => {
    const rows = buildOverdueIntakeRows(
      [
        at('taken', '2026-12-09T08:00:00Z', { status: 'INTAKE' }),
        at('running', '2026-12-09T08:00:00Z', { status: 'IN_PROGRESS' }),
        at('floor', '2026-12-09T08:00:00Z', { occupancyKind: 'OVERDUE_ON_FLOOR' }),
      ],
      NOW,
      TZ,
      RANGE.fromMs,
    )
    expect(rows).toEqual([])
  })
})

function withoutBay(id: string, scheduledStartAt: string | null) {
  return {
    orderId: id,
    orderNumber: `WO-${id}`,
    status: 'SCHEDULED' as const,
    scheduledStartAt,
    scheduledEndAt: scheduledStartAt,
    customer: { id: `c-${id}`, displayName: 'Anna Muster' },
    vehicle: { id: `v-${id}`, make: 'VW', model: 'Golf', year: 0, plate: 'W-1' },
  }
}

describe('planned orders without a bay (AUT-2836)', () => {
  const planner = {
    bookings: [at('booked', '2026-12-10T10:00:00Z')],
    unassignedOrders: [
      withoutBay('phone', '2026-12-10T08:00:00Z'),
      withoutBay('earlier', '2026-12-09T08:00:00Z'),
      withoutBay('undated', null),
    ],
  }

  it('lists them for today next to the bay bookings', () => {
    const rows = buildIntakeTodayRows(intakeAppointments(planner), NOW, TZ, RANGE)
    expect(rows.map((row) => [row.orderId, row.time, row.state])).toEqual([
      ['phone', '09:00', 'expected'],
      ['booked', '11:00', 'expected'],
    ])
  })

  it('lists an open one of an earlier day as overdue', () => {
    const rows = buildOverdueIntakeRows(intakeAppointments(planner), NOW, TZ, RANGE.fromMs)
    expect(rows.map((row) => [row.orderId, row.state])).toEqual([['earlier', 'overdue']])
  })

  it('tolerates a missing vehicle', () => {
    const appointments = intakeAppointments({ bookings: [], unassignedOrders: [{ ...withoutBay('a', '2026-12-10T08:00:00Z'), vehicle: null }] })
    expect(buildIntakeTodayRows(appointments, NOW, TZ, RANGE)[0]).toMatchObject({ vehicleId: '', plate: '', vehicle: '' })
  })

  it('reports a cut-off list only while a hidden order could be an appointment', () => {
    const dated = [withoutBay('a', '2026-12-10T08:00:00Z')]
    expect(hasHiddenIntakeAppointments({ unassignedOrders: dated, unassignedTotal: 21 })).toBe(true)
    expect(hasHiddenIntakeAppointments({ unassignedOrders: dated, unassignedTotal: 1 })).toBe(false)
    expect(hasHiddenIntakeAppointments({ unassignedOrders: [...dated, withoutBay('b', null)], unassignedTotal: 21 })).toBe(false)
    expect(hasHiddenIntakeAppointments(undefined)).toBe(false)
  })
})

describe('bring time (AUT-4622)', () => {
  // Work starts 11:00 in Vienna, the car was due 08:00; now is 08:30.
  const due = at('due', '2026-12-10T10:00:00Z', { bringAt: '2026-12-10T07:00:00Z' })

  it('is late after the bring time although the work starts later', () => {
    const [row] = buildIntakeTodayRows([due], NOW, TZ, RANGE)
    expect(row).toMatchObject({ time: '08:00', state: 'overdue' })
  })

  it('expects a car brought the evening before on that day, not on the day of the work', () => {
    const evening = at('drop', '2026-12-11T08:00:00Z', { bringAt: '2026-12-10T17:00:00Z' })
    expect(buildIntakeTodayRows([evening], NOW, TZ, RANGE)).toMatchObject([{ time: '18:00', state: 'expected' }])
    const nextDay = { fromMs: RANGE.toMs, toMs: RANGE.toMs + 86_400_000 }
    expect(buildIntakeTodayRows([evening], NOW, TZ, nextDay)).toEqual([])
    expect(buildOverdueIntakeRows([evening], NOW, TZ, nextDay.fromMs)).toHaveLength(1)
  })
})

describe('next visit of a car the customer took along (AUT-4621)', () => {
  const second = at('second', '2026-12-10T10:00:00Z', { status: 'IN_PROGRESS', carWithCustomer: true })

  it('lists it as expected today, not as accepted', () => {
    const rows = buildIntakeTodayRows([second], NOW, TZ, RANGE)
    expect(rows.map((row) => [row.state, row.secondVisit])).toEqual([['expected', true]])
  })

  it('keeps it as overdue when the customer did not come', () => {
    const missed = at('missed', '2026-12-08T10:00:00Z', { status: 'IN_PROGRESS', carWithCustomer: true })
    expect(buildOverdueIntakeRows([missed], NOW, TZ, RANGE.fromMs).map((row) => row.orderId)).toEqual(['missed'])
  })
})
