import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { PlannerAffectedFocusContext, PlannerAwayOrdersContext } from './planner-pending-moves'
import { PlannerAwayBar } from './PlannerAwayBar'
import { PlannerBookingBlock } from './PlannerBookingBlock'

describe('PlannerAwayBar', () => {
  it('renders nothing without absences', () => {
    render(<PlannerAwayBar days={[]} timezone="Europe/Vienna" affectedCount={0} onlyAffected={false} onToggleOnlyAffected={() => undefined} />)
    expect(screen.queryByTestId('planner-away-bar')).toBeNull()
  })

  it('shows the away name per day and toggles the affected filter', () => {
    const toggle = vi.fn()
    render(
      <PlannerAwayBar
        days={[
          {
            date: '2026-08-21',
            names: ['Florian Brandl', 'Lukas Hofer'],
            entries: [
              { name: 'Florian Brandl', dayPart: 'FULL' },
              { name: 'Lukas Hofer', dayPart: 'MORNING' },
            ],
          },
        ]}
        timezone="Europe/Vienna"
        affectedCount={3}
        onlyAffected={false}
        onToggleOnlyAffected={toggle}
      />,
    )
    const text = screen.getByTestId('planner-away-2026-08-21').textContent
    expect(text).toContain('Florian Brandl')
    expect(text).toMatch(/Lukas Hofer \((Vormittag|Morning)\)/)
    fireEvent.click(screen.getByTestId('planner-away-filter'))
    expect(toggle).toHaveBeenCalledTimes(1)
  })

  it('marks an affected booking card', () => {
    render(
      <MemoryRouter>
        <PlannerAwayOrdersContext.Provider value={new Set(['0001__2026-08-21'])}>
          <PlannerBookingBlock timezone="Europe/Vienna" booking={plannerBooking('0001', '08:00', '09:00')} week={{ date: '2026-08-21', timezone: 'Europe/Vienna' }} />
          <PlannerBookingBlock timezone="Europe/Vienna" booking={plannerBooking('0002', '08:00', '09:00')} week={{ date: '2026-08-21', timezone: 'Europe/Vienna' }} />
        </PlannerAwayOrdersContext.Provider>
      </MemoryRouter>,
    )
    expect(screen.getAllByText(/mechanicAway|Abwesend/)).toHaveLength(1)
  })

  it.each([false, true])('marks an affected day card with tyreSets=%s', (withTyres) => {
    const booking = { ...plannerBooking('0001', '08:00', '09:00'), mechanicName: 'Florian Brandl' }
    render(
      <MemoryRouter>
        <PlannerAwayOrdersContext.Provider value={new Set(['0001__2026-08-21'])}>
          <PlannerBookingBlock
            date="2026-08-21"
            timezone="Europe/Vienna"
            booking={withTyres ? { ...booking, tyreSets: [{ id: 's1', label: 'Winter', season: 'WINTER', locationCode: 'R1', binLabel: 'B1', worstStatus: 'URGENT' }] } : booking}
          />
        </PlannerAwayOrdersContext.Provider>
      </MemoryRouter>,
    )
    expect(screen.getAllByText(/mechanicAway|Abwesend/)).toHaveLength(1)
  })

  it('marks a multi-day card only on the day the mechanic is away (AUT-2411)', () => {
    const booking = {
      ...plannerBooking('0001', '08:00', '09:00'),
      scheduledStartAt: '2026-12-10T10:00:00Z',
      scheduledEndAt: '2026-12-12T10:00:00Z',
    }
    const renderDay = (date: string) =>
      render(
        <MemoryRouter>
          <PlannerAwayOrdersContext.Provider value={new Set(['0001__2026-12-10', '0001__2026-12-11'])}>
            <PlannerBookingBlock timezone="Europe/Vienna" booking={booking} week={{ date, timezone: 'Europe/Vienna' }} />
          </PlannerAwayOrdersContext.Provider>
        </MemoryRouter>,
      )
    const friday = renderDay('2026-12-11')
    expect(screen.getAllByText(/mechanicAway|Abwesend/)).toHaveLength(1)
    friday.unmount()
    renderDay('2026-12-12')
    expect(screen.queryByText(/mechanicAway|Abwesend/)).toBeNull()
    expect(screen.getByTestId('planner-booking-day-part')).toBeTruthy()
  })

  it.each([
    ['filter off', null, [null, null]],
    ['filter on', new Set(['0001']), ['affected', 'other']],
  ])('keeps every card and marks the affected one, %s (AUT-4138)', (_name, focused, expected) => {
    render(
      <MemoryRouter>
        <PlannerAffectedFocusContext.Provider value={focused}>
          <PlannerBookingBlock timezone="Europe/Vienna" booking={plannerBooking('0001', '08:00', '09:00')} />
          <PlannerBookingBlock timezone="Europe/Vienna" booking={plannerBooking('0002', '08:00', '09:00')} />
        </PlannerAffectedFocusContext.Provider>
      </MemoryRouter>,
    )
    const marks = ['0001', '0002'].map((id) => screen.getByTestId(`planner-booking-${id}`).getAttribute('data-affected-focus'))
    expect(marks).toEqual(expected)
  })
})
