import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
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

  it('marks ended slots as past: disabled, no click, no drop target (AUT-2062)', () => {
    const date = '2026-12-06'
    const timezone = 'Europe/Vienna'
    const hours = { isClosed: false, openTime: '07:30', closeTime: '17:00' }
    const slots = buildSlots(hours, 60, timezone, date)
    const onSlotClick = vi.fn()
    // 12:00 Vienna: morning slots ended, afternoon slots are still open.
    render(
      <MemoryRouter>
        <PlannerDayGrid
          bays={[{ id: 'bay-2', name: 'Bay 2' }]}
          date={date}
          timezone={timezone}
          hours={hours}
          slots={slots}
          bookings={[]}
          onSlotClick={onSlotClick}
          now={new Date('2026-12-06T11:00:00.000Z')}
        />
      </MemoryRouter>,
    )

    const first = screen.getByTestId(`planner-slot-bay-2__${slots[0]!.start.toISOString()}`)
    const last = screen.getByTestId(`planner-slot-bay-2__${slots[slots.length - 1]!.start.toISOString()}`)
    expect({ firstPast: first.dataset.past, firstDisabled: (first as HTMLButtonElement).disabled })
      .toEqual({ firstPast: 'true', firstDisabled: true })
    expect({ lastPast: last.dataset.past, lastDisabled: (last as HTMLButtonElement).disabled })
      .toEqual({ lastPast: undefined, lastDisabled: false })

    fireEvent.click(first)
    expect(onSlotClick).not.toHaveBeenCalled()
    fireEvent.click(last)
    expect(onSlotClick).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['10:40Z, running slot started 10 min ago stays open', '2026-12-06T10:40:00.000Z', undefined],
    ['10:50Z, running slot started 20 min ago is greyed like the drop guard', '2026-12-06T10:50:00.000Z', 'true'],
  ])('%s (AUT-2062)', (_label, nowIso, expectedPast) => {
    const date = '2026-12-06'
    const timezone = 'Europe/Vienna'
    const hours = { isClosed: false, openTime: '07:30', closeTime: '17:00' }
    const slots = buildSlots(hours, 60, timezone, date)
    render(
      <MemoryRouter>
        <PlannerDayGrid
          bays={[{ id: 'bay-2', name: 'Bay 2' }]}
          date={date}
          timezone={timezone}
          hours={hours}
          slots={slots}
          bookings={[]}
          onSlotClick={() => undefined}
          now={new Date(nowIso)}
        />
      </MemoryRouter>,
    )

    // The slot 11:30 Vienna starts at 10:30Z.
    const running = screen.getByTestId('planner-slot-bay-2__2026-12-06T10:30:00.000Z')
    expect(running.dataset.past).toBe(expectedPast)
  })

  it('AUT-2136: WHEN a bay is inactive THEN its slots take no booking click', () => {
    const date = '2026-08-21'
    const hours = { isClosed: false, openTime: '07:30', closeTime: '17:00' }
    const onSlotClick = vi.fn()
    render(
      <MemoryRouter>
        <PlannerDayGrid
          bays={[
            { id: 'bay-1', name: 'Bay 1', isActive: false },
            { id: 'bay-2', name: 'Bay 2', isActive: true },
          ]}
          date={date}
          timezone="Europe/Vienna"
          hours={hours}
          slots={buildSlots(hours, 60, 'Europe/Vienna', date)}
          bookings={[]}
          onSlotClick={onSlotClick}
          now={new Date('2026-08-20T00:00:00.000Z')}
        />
      </MemoryRouter>,
    )

    const inactive = screen.getAllByTestId(/^planner-slot-bay-1__/)[0]!
    const active = screen.getAllByTestId(/^planner-slot-bay-2__/)[0]!
    expect(inactive).toBeDisabled()
    fireEvent.click(inactive)
    expect(onSlotClick).not.toHaveBeenCalled()
    expect(active).toBeEnabled()
    fireEvent.click(active)
    expect(onSlotClick).toHaveBeenCalledTimes(1)
  })

  it('marks bookings outside the opening window as conflict and keeps in-window ones plain (AUT-2137)', () => {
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
          bookings={[plannerBooking('0001', '08:00', '09:30'), plannerBooking('0002', '14:00', '16:00')]}
          onSlotClick={() => undefined}
          now={new Date('2026-08-01T00:00:00.000Z')}
        />
      </MemoryRouter>,
    )

    expect({
      inside: screen.getByTestId('planner-booking-0001').dataset.conflict,
      late: screen.getByTestId('planner-booking-0002').dataset.conflict,
    }).toEqual({ inside: undefined, late: 'true' })
  })
})

describe('PlannerDayGrid online requests (AUT-3812)', () => {
  const date = '2026-08-21'
  const hours = { isClosed: false, openTime: '07:30', closeTime: '17:00' }
  const request = {
    requestId: 'req-1',
    bayId: 'bay-2',
    customerName: 'Klaus Kombi',
    start: '2026-08-21T06:00:00.000Z',
    end: '2026-08-21T08:00:00.000Z',
  }

  function renderWithRequest(bookings: PlannerBooking[]) {
    render(
      <MemoryRouter>
        <PlannerDayGrid
          bays={[{ id: 'bay-2', name: 'Bay 2' }]}
          date={date}
          timezone="Europe/Vienna"
          hours={hours}
          slots={buildSlots(hours, 60, 'Europe/Vienna', date)}
          bookings={bookings}
          onlineRequests={[request]}
          onSlotClick={() => undefined}
        />
      </MemoryRouter>,
    )
    return screen.getByTestId('planner-online-request-req-1')
  }

  it('WHEN a request holds a bay THEN the row shows it dashed with name and time, linking to the request', () => {
    const block = renderWithRequest([])

    expect(block).toHaveTextContent('Online-Anfrage · Klaus Kombi')
    expect(block).toHaveTextContent('08:00–10:00')
    expect(block).toHaveClass('border-dashed')
    expect(block).toHaveAttribute('href', expect.stringContaining('/workshop/booking-requests?action='))
    expect(block.style.width).not.toBe('')
  })

  it('WHEN an order overlaps a held time THEN both get their own lane', () => {
    const block = renderWithRequest([plannerBooking('0001', '06:00', '08:00')])

    const card = screen.getByRole<HTMLButtonElement>('button', { name: /0001/ })
    expect(block.style.top).not.toBe(card.style.top)
  })
})
