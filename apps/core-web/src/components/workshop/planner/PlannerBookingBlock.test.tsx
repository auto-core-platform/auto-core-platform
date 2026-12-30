import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlannerBooking } from '@/api/workshop'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { PlannerBookingBlock } from './PlannerBookingBlock'
import { orderTyreSetsForDate } from './planner-tyre-sets'

const winter = {
  id: 'set-w',
  label: 'Winter',
  season: 'WINTER' as const,
  locationCode: 'QA1130R-R01',
  binLabel: 'QA1130R-R01-A3',
  worstStatus: 'GOOD' as const,
}
const summer = { ...winter, id: 'set-s', label: 'Sommer', season: 'SUMMER' as const, binLabel: 'B1' }

function renderBlock(booking: PlannerBooking, week?: { date: string; timezone: string }) {
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<PlannerBookingBlock timezone="Europe/Vienna" booking={booking} week={week} />} />
        <Route path="/workshop/tyre-storage/:id" element={<p>tyre set page</p>} />
        <Route path="/workshop/orders/:id" element={<p>order page</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('PlannerBookingBlock tyre chip', () => {
  it('shows the location code and bin of the stored set', () => {
    renderBlock({ ...plannerBooking('0074', '08:00', '09:00'), tyreSets: [winter] })

    const chip = screen.getByTestId('planner-tyre-chip-0074')
    expect(chip).toHaveTextContent('QA1130R-R01 · QA1130R-R01-A3')
    expect(chip).not.toHaveTextContent(/urgent/i)
  })

  it('marks an urgent set', () => {
    renderBlock(
      { ...plannerBooking('0075', '08:00', '09:00'), tyreSets: [{ ...winter, worstStatus: 'URGENT' }] },
      { date: '2026-08-21', timezone: 'Europe/Vienna' },
    )

    expect(within(screen.getByTestId('planner-tyre-chip-0075')).getByText(/^(Urgent|Dringend)$/)).toBeVisible()
  })

  it('leaves the block unchanged without stored sets', () => {
    renderBlock(plannerBooking('0076', '08:00', '09:00'))

    expect(screen.queryByTestId('planner-tyre-chip-0076')).toBeNull()
  })

  it('lists the season of the planned date first and counts the rest', () => {
    renderBlock({ ...plannerBooking('0077', '08:00', '09:00'), tyreSets: [winter, summer] })

    const chip = screen.getByTestId('planner-tyre-chip-0077')
    expect(chip).toHaveTextContent('QA1130R-R01 · B1')
    expect(chip).toHaveTextContent('+1')
  })

  it('opens the set, not the order', () => {
    renderBlock({ ...plannerBooking('0074', '08:00', '09:00'), tyreSets: [winter] })

    fireEvent.click(screen.getByTestId('planner-tyre-chip-0074'))

    expect(screen.getByText('tyre set page')).toBeVisible()
  })

  it('orders winter first for a December date', () => {
    expect(orderTyreSetsForDate([summer, winter], '2026-12-01T08:00:00Z').map((s) => s.id)).toEqual([
      'set-w',
      'set-s',
    ])
  })
})

describe('PlannerBookingBlock mechanic overlap', () => {
  const warning = {
    type: 'MECHANIC_OVERLAP' as const,
    orderId: '0014',
    orderNumber: 'WO-2026-0014',
    mechanicName: 'Lukas Hofer',
  }

  it('WHEN the booking carries a mechanic warning THEN a marker names the mechanic and the other order', () => {
    renderBlock({ ...plannerBooking('0012', '13:00', '15:00'), warnings: [warning] })

    expect(screen.getByTestId('planner-overlap-0012')).toHaveAttribute(
      'aria-label',
      'Lukas Hofer gleichzeitig in WO-2026-0014',
    )
  })

  it('WHEN the booking has no warning THEN no marker is shown', () => {
    renderBlock(plannerBooking('0012', '13:00', '15:00'), { date: '2026-08-21', timezone: 'Europe/Vienna' })

    expect(screen.queryByTestId('planner-overlap-0012')).toBeNull()
  })
})

describe('PlannerBookingBlock customer notice marker (AUT-2078)', () => {
  it('marks a moved appointment whose customer is not yet informed', () => {
    renderBlock({ ...plannerBooking('0010', '08:00', '09:00'), customerNotInformed: true })

    expect(screen.getByTestId('planner-booking-customer-not-informed')).toHaveTextContent(
      /Nicht informiert|Not informed/,
    )
  })

  it('shows no marker once the customer is informed', () => {
    renderBlock(plannerBooking('0011', '08:00', '09:00'))

    expect(screen.queryByTestId('planner-booking-customer-not-informed')).toBeNull()
  })
})

describe('PlannerBookingBlock peek (AUT-2082)', () => {
  const withCustomer = {
    ...plannerBooking('0090', '08:00', '09:00'),
    customer: { id: 'c-1', displayName: 'Johanna Huber' },
    reportedIssue: 'Bremsen quietschen',
    mechanicName: 'Ada Lovelace',
  }

  it('shows customer and vehicle model on the card', () => {
    renderBlock(withCustomer)

    const card = screen.getByTestId('planner-booking-0090')
    expect(card).toHaveTextContent('Johanna Huber')
    expect(card).toHaveTextContent('W-0090A · VW Golf')
  })

  it('opens a peek with the reason instead of navigating, then the order on demand', () => {
    renderBlock(withCustomer)

    fireEvent.click(screen.getByTestId('planner-booking-0090'))

    const peek = screen.getByTestId('planner-peek-0090')
    expect(peek).toHaveTextContent('Bremsen quietschen')
    expect(peek).toHaveTextContent('Ada Lovelace')
    expect(screen.queryByText('order page')).toBeNull()

    fireEvent.click(screen.getByTestId('planner-peek-open-0090'))
    expect(screen.getByText('order page')).toBeVisible()
  })

  it('omits rows without data and still renders without a customer', () => {
    renderBlock(plannerBooking('0091', '08:00', '09:00'))

    fireEvent.click(screen.getByTestId('planner-booking-0091'))

    const peek = screen.getByTestId('planner-peek-0091')
    expect(peek).toHaveTextContent('VW Golf · W-0091A')
    expect(peek).not.toHaveTextContent(/Anlass|Reason/)
  })
})

describe('PlannerBookingBlock week status (AUT-2086)', () => {
  // Before the fixture's appointment: a planned order whose start has passed reads as a no-show.
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-20T08:00:00.000Z') }))
  afterEach(() => vi.useRealTimers())

  it.each([
    ['SCHEDULED', 'Ge'],
    ['INTAKE', 'An'],
    ['IN_PROGRESS', 'In'],
  ] as const)('shows %s as "%s" next to the dot on week cards', (status, letters) => {
    renderBlock(plannerBooking('0092', '08:00', '09:00', { status }), { date: '2026-08-21', timezone: 'Europe/Vienna' })

    expect(screen.getByTestId('planner-status-abbr')).toHaveTextContent(new RegExp(`^${letters}$`))
  })

  it('keeps day cards on the full status badge', () => {
    renderBlock(plannerBooking('0093', '08:00', '09:00'))

    expect(screen.queryByTestId('planner-status-abbr')).toBeNull()
  })
})

describe('PlannerBookingBlock overdue running order (AUT-2409)', () => {
  it('flags an overdue running order with the date its planned end passed', () => {
    renderBlock({
      ...plannerBooking('0053', '08:00', '17:00'),
      status: 'IN_PROGRESS',
      occupancyKind: 'OVERDUE_ON_FLOOR',
      overdueSince: '2026-12-08T10:00:00.000Z',
    })

    expect(screen.getByTestId('planner-booking-overdue')).toHaveTextContent('08.12.2026')
  })

  it('shows no overdue flag on a regular booking', () => {
    renderBlock(plannerBooking('0054', '08:00', '09:00'))

    expect(screen.queryByTestId('planner-booking-overdue')).not.toBeInTheDocument()
  })
})

describe('PlannerBookingBlock bring time (AUT-4622)', () => {
  it('keeps the work window and names the bring time', () => {
    renderBlock(plannerBooking('0042', '11:00', '12:00', { bringAt: '2026-08-21T07:30:00.000Z' }))
    expect(screen.getByTestId('planner-bring-0042')).toHaveTextContent(/^Bringen \d{2}:30$/)
  })

  it('marks a key drop and shows nothing without an own time', () => {
    renderBlock(plannerBooking('0043', '11:00', '12:00', { bringAt: '2026-08-20T17:00:00.000Z', keyDrop: true }))
    expect(screen.getByTestId('planner-bring-0043')).toHaveTextContent(/^Schlüssel 20\.08\.2026/)
    renderBlock(plannerBooking('0044', '11:00', '12:00'))
    expect(screen.queryByTestId('planner-bring-0044')).not.toBeInTheDocument()
  })
})

describe('PlannerBookingBlock no-show (AUT-3766)', () => {
  const planned = plannerBooking('0094', '08:00', '09:00', { status: 'SCHEDULED' })
  const at = (minutes: number) => new Date(Date.parse(planned.scheduledStartAt) + minutes * 60_000)
  afterEach(() => vi.useRealTimers())

  it.each([
    [29, 'Ge'],
    [30, 'Ni'],
  ])('shows "%s" minutes after the start as "%s" on week cards', (minutes, letters) => {
    vi.useFakeTimers({ toFake: ['Date'], now: at(minutes) })
    renderBlock(planned, { date: '2026-08-21', timezone: 'Europe/Vienna' })

    expect(screen.getByTestId('planner-status-abbr')).toHaveTextContent(letters)
  })

  it('names the no-show on the day card and in the peek', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: at(60) })
    renderBlock(planned)

    expect(screen.getByText(/^(No-show|Nicht erschienen)$/)).toBeVisible()
    fireEvent.click(screen.getByText(planned.orderNumber))
    expect(within(screen.getByTestId('planner-peek-0094')).getByText(/^(No-show|Nicht erschienen)$/)).toBeVisible()
  })
})

describe('PlannerBookingBlock waiting customer (AUT-4130)', () => {
  it('WHEN the customer waits THEN the card says so', () => {
    renderBlock({ ...plannerBooking('0090', '08:00', '09:00'), customerWaits: true })

    expect(screen.getByTestId('planner-waits-0090')).toHaveTextContent(/^(Customer waits|Customer is waiting|Kunde wartet)$/)
  })

  it('WHEN the customer does not wait THEN the card has no such mark', () => {
    renderBlock(plannerBooking('0091', '08:00', '09:00'))

    expect(screen.queryByTestId('planner-waits-0091')).toBeNull()
  })
})
