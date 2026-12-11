import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { PlannerAwayOrdersContext } from './planner-pending-moves'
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
      <PlannerAwayBar days={[{ date: '2026-08-21', names: ['Florian Brandl'] }]} timezone="Europe/Vienna" affectedCount={3} onlyAffected={false} onToggleOnlyAffected={toggle} />,
    )
    expect(screen.getByTestId('planner-away-2026-08-21').textContent).toContain('Florian Brandl')
    fireEvent.click(screen.getByTestId('planner-away-filter'))
    expect(toggle).toHaveBeenCalledTimes(1)
  })

  it('marks an affected booking card', () => {
    render(
      <MemoryRouter>
        <PlannerAwayOrdersContext.Provider value={new Set(['0001'])}>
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
        <PlannerAwayOrdersContext.Provider value={new Set(['0001'])}>
          <PlannerBookingBlock
            timezone="Europe/Vienna"
            booking={withTyres ? { ...booking, tyreSets: [{ id: 's1', label: 'Winter', season: 'WINTER', locationCode: 'R1', binLabel: 'B1', worstStatus: 'URGENT' }] } : booking}
          />
        </PlannerAwayOrdersContext.Provider>
      </MemoryRouter>,
    )
    expect(screen.getAllByText(/mechanicAway|Abwesend/)).toHaveLength(1)
  })
})
