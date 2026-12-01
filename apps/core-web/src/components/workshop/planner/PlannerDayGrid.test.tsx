import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { buildSlots } from '@/features/workshop/planner/planner-hours'
import { plannerBooking } from '@/test/planner-booking.fixture'
import type { PlannerBooking } from '@/api/workshop'
import { PlannerDayGrid } from './PlannerDayGrid'

function renderDay(bookings: PlannerBooking[]) {
  const date = '2026-08-21'
  const timezone = 'Europe/Vienna'
  const hours = { isClosed: false, openTime: '07:30', closeTime: '17:00' }
  render(
    <MemoryRouter>
      <PlannerDayGrid
        bays={[{ id: 'bay-2', name: 'Bay 2' }]}
        date={date}
        timezone={timezone}
        hours={hours}
        slots={buildSlots(hours, 60, timezone, date)}
        bookings={bookings}
        onSlotClick={() => undefined}
      />
    </MemoryRouter>,
  )

  return bookings.map(({ orderNumber }) =>
    screen.getByRole<HTMLButtonElement>('button', { name: new RegExp(orderNumber) }).style.top,
  )
}

describe('PlannerDayGrid', () => {
  it.each([2, 3])('uses %i lanes and displays every order number when bookings overlap', (count) => {
    const bookings = [
      plannerBooking('0001', '07:00', '10:00'),
      plannerBooking('0002', '07:30', '10:30'),
      plannerBooking('0003', '08:00', '11:00'),
    ].slice(0, count)

    expect(new Set(renderDay(bookings)).size).toBe(count)
  })

  it('keeps back-to-back short bookings in one lane', () => {
    const laneTops = renderDay([
      plannerBooking('0001', '06:00', '06:30'),
      plannerBooking('0002', '06:30', '07:00'),
    ])

    expect(new Set(laneTops).size).toBe(1)
  })
})
