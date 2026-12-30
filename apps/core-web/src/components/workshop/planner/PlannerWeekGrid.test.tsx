import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlannerBooking } from '@/api/workshop'
import { plannerBooking } from '@/test/planner-booking.fixture'
import deWorkshop from '../../../../../../locales/de/workshop.json'
import { PlannerAffectedFocusContext } from './planner-pending-moves'
import { PlannerWeekGrid } from './PlannerWeekGrid'

function renderWeek(bookings: PlannerBooking[], overrides: Partial<ComponentProps<typeof PlannerWeekGrid>> = {}) {
  render(
    <MemoryRouter>
      <PlannerWeekGrid
        bays={[{ id: 'bay-2', name: 'Bay 2' }]}
        dates={['2026-08-21']}
        timezone="Europe/Vienna"
        openings={[{ weekday: 5, isClosed: false, openTime: '07:30', closeTime: '17:00' }]}
        holidays={[]}
        bookings={bookings}
        onDayClick={() => undefined}
        onShowDay={() => undefined}
        {...overrides}
      />
    </MemoryRouter>,
  )
}

describe('PlannerWeekGrid', () => {
  it('gives a 90-minute order the cell width and displays the plate and local time', () => {
    renderWeek([plannerBooking('0074', '08:00', '09:30')])

    const card = screen.getByTestId('planner-booking-0074')
    expect({
      durationWidth: card.style.width,
      plate: within(card).queryByText('W-0074A')?.textContent,
      time: within(card).queryByText('10:00–11:30')?.textContent,
    }).toEqual({ durationWidth: '', plate: 'W-0074A', time: '10:00–11:30' })
  })

  it('lists overlapping orders in the same cell in start-time order', () => {
    renderWeek([
      plannerBooking('0002', '08:30', '10:30'),
      plannerBooking('0001', '08:00', '10:00'),
    ])

    const cell = screen.getByTestId('planner-week-slot-bay-2__2026-08-21')
    expect(within(cell).getAllByTestId(/^planner-booking-/).map((card) => card.dataset.testid))
      .toEqual(['planner-booking-0001', 'planner-booking-0002'])
  })

  it('marks days before today as past and non-interactive, today and later stay open (AUT-2062)', () => {
    const onDayClick = vi.fn()
    render(
      <MemoryRouter>
        <PlannerWeekGrid
          bays={[{ id: 'bay-2', name: 'Bay 2' }]}
          dates={['2026-11-30', '2026-12-06', '2026-12-07']}
          timezone="Europe/Vienna"
          openings={[0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
            weekday,
            isClosed: false,
            openTime: '07:30',
            closeTime: '17:00',
          }))}
          holidays={[]}
          bookings={[]}
          onDayClick={onDayClick}
          onShowDay={() => undefined}
          now={new Date('2026-12-06T12:00:00.000Z')}
        />
      </MemoryRouter>,
    )

    const past = screen.getByTestId('planner-week-slot-bay-2__2026-11-30')
    const today = screen.getByTestId('planner-week-slot-bay-2__2026-12-06')
    const future = screen.getByTestId('planner-week-slot-bay-2__2026-12-07')
    expect([past.dataset.past, today.dataset.past, future.dataset.past]).toEqual([
      'true',
      undefined,
      undefined,
    ])

    fireEvent.click(within(past).getByRole('button'))
    expect(onDayClick).not.toHaveBeenCalled()
    fireEvent.click(within(today).getByRole('button'))
    expect(onDayClick).toHaveBeenCalledTimes(1)
  })

  it('AUT-2136: WHEN a bay is inactive THEN it keeps its own row marked inaktiv with its booking', () => {
    render(
      <MemoryRouter>
        <PlannerWeekGrid
          bays={[
            { id: 'bay-1', name: 'Bühne 1', isActive: false },
            { id: 'bay-2', name: 'Bühne 2', isActive: true },
          ]}
          dates={['2026-08-21']}
          timezone="Europe/Vienna"
          openings={[{ weekday: 5, isClosed: false, openTime: '07:30', closeTime: '17:00' }]}
          holidays={[]}
          bookings={[{ ...plannerBooking('0001', '08:00', '09:00'), bayId: 'bay-1' }]}
          onDayClick={() => undefined}
          onShowDay={() => undefined}
          now={new Date('2026-08-20T00:00:00.000Z')}
        />
      </MemoryRouter>,
    )

    expect(screen.getByText('Bühne 1 (inaktiv)')).toBeInTheDocument()
    expect(screen.getByText('Bühne 2')).toBeInTheDocument()
    expect(within(screen.getByTestId('planner-week-slot-bay-1__2026-08-21')).getByTestId('planner-booking-0001')).toBeInTheDocument()
    const [inactiveButton] = within(screen.getByTestId('planner-week-slot-bay-1__2026-08-21')).getAllByRole('button')
    expect(inactiveButton).toBeDisabled()
    const activeCell = screen.getByTestId('planner-week-slot-bay-2__2026-08-21')
    expect(within(activeCell).getByRole('button')).toBeEnabled()
  })

  it('marks a booking on a closed holiday as a conflict, but not on an open day (AUT-2137)', () => {
    const now = new Date('2026-08-01T00:00:00.000Z')
    const props = {
      bays: [{ id: 'bay-2', name: 'Bay 2' }],
      timezone: 'Europe/Vienna',
      openings: [{ weekday: 5, isClosed: false, openTime: '07:30', closeTime: '17:00' }],
      bookings: [plannerBooking('0001', '08:00', '09:30')],
      onDayClick: () => undefined,
      onShowDay: () => undefined,
      now,
    }
    const { rerender } = render(
      <MemoryRouter>
        <PlannerWeekGrid
          {...props}
          dates={['2026-08-21']}
          holidays={[{ date: '2026-08-21', name: 'Betriebsversammlung', isClosed: true }]}
        />
      </MemoryRouter>,
    )
    const closedCard = screen.getByTestId('planner-booking-0001')
    expect({
      conflict: closedCard.dataset.conflict,
      label: within(closedCard).queryByTestId('planner-booking-conflict')?.textContent,
    }).toEqual({ conflict: 'true', label: 'Feiertag: Betriebsversammlung' })

    rerender(
      <MemoryRouter>
        <PlannerWeekGrid {...props} dates={['2026-08-21']} holidays={[]} />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('planner-booking-0001').dataset.conflict).toBeUndefined()
  })
})

describe('PlannerWeekGrid compact and sticky layout (AUT-2083)', () => {
  const originalMatchMedia = window.matchMedia
  const setCompact = (matches: boolean) => {
    window.matchMedia = ((query: string) => ({
      matches,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia
  }
  beforeEach(() => setCompact(false))
  afterEach(() => {
    window.matchMedia = originalMatchMedia
  })

  it('pins the bay column and the day header in the wide grid', () => {
    renderWeek([])
    expect(screen.getByText('Bay 2').className).toContain('left-0')
    expect(screen.getByText(deWorkshop.planner.grid.bay).className).toContain('top-0')
    expect(screen.queryByTestId('planner-week-compact')).toBeNull()
  })

  it('lists each day with its bay rows below lg and keeps the cell test ids', () => {
    setCompact(true)
    renderWeek([plannerBooking('0074', '08:00', '09:30')])
    const compact = screen.getByTestId('planner-week-compact')
    expect(within(compact).getAllByRole('heading')).toHaveLength(1)
    const cell = within(compact).getByTestId('planner-week-slot-bay-2__2026-08-21')
    expect(within(cell).getByTestId('planner-booking-0074').textContent).toContain('W-0074A')
  })

  it('shows the closed hint for a bay without bookings in the compact list', () => {
    setCompact(true)
    renderWeek([], { dates: ['2026-08-23'], openings: [], now: new Date('2026-08-17T04:00:00.000Z') })
    expect(screen.getByTestId('planner-week-compact').textContent).toContain(deWorkshop.planner.grid.closed)
  })
})

describe('PlannerWeekGrid online requests (AUT-3812)', () => {
  const request = {
    requestId: 'req-1',
    bayId: 'bay-2',
    customerName: 'Klaus Kombi',
    start: '2026-08-21T06:00:00.000Z',
    end: '2026-08-21T08:00:00.000Z',
  }
  const cellId = 'planner-week-slot-bay-2__2026-08-21'

  it('WHEN a request holds a bay day THEN the cell shows it with time and link, next to the orders', () => {
    renderWeek([plannerBooking('0001', '10:00', '11:00')], { onlineRequests: [request] })

    const block = within(screen.getByTestId(cellId)).getByTestId('planner-online-request-req-1')
    expect(block).toHaveTextContent('Online-Anfrage · Klaus Kombi')
    expect(block).toHaveTextContent('08:00–10:00')
    expect(block).toHaveAttribute('href', expect.stringContaining('/workshop/booking-requests?action='))
    expect(screen.getByTestId('planner-booking-0001')).toBeInTheDocument()
  })

  it('WHEN the request is for another bay THEN the cell stays free', () => {
    renderWeek([], { onlineRequests: [{ ...request, bayId: 'bay-9' }] })

    expect(screen.queryByTestId('planner-online-request-req-1')).toBeNull()
  })

  it('brings an affected order out of the "+N" chip and marks a chip that still hides one (AUT-4138)', () => {
    render(
      <MemoryRouter>
        <PlannerAffectedFocusContext.Provider value={new Set(['0003', '0004', '0005'])}>
          <PlannerWeekGrid
            bays={[{ id: 'bay-2', name: 'Bay 2' }]}
            dates={['2026-08-21']}
            timezone="Europe/Vienna"
            openings={[{ weekday: 5, isClosed: false, openTime: '07:30', closeTime: '17:00' }]}
            holidays={[]}
            bookings={['0001', '0002', '0003', '0004', '0005'].map((id, index) => plannerBooking(id, `0${index + 5}:00`, `0${index + 5}:45`))}
            onDayClick={() => undefined}
            onShowDay={() => undefined}
          />
        </PlannerAffectedFocusContext.Provider>
      </MemoryRouter>,
    )
    const cell = screen.getByTestId('planner-week-slot-bay-2__2026-08-21')
    expect(within(cell).getAllByTestId(/^planner-booking-\d/).map((card) => card.dataset.testid))
      .toEqual(['planner-booking-0003', 'planner-booking-0004'])
    expect(within(cell).getByText('+3').getAttribute('data-affected')).toBe('true')
  })
})
