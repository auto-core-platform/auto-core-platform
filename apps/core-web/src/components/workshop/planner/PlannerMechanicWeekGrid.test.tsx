import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { PlannerMechanicWeekGrid } from './PlannerMechanicWeekGrid'

vi.mock('@/api/workshop', () => ({
  useWorkshopResources: () => ({
    data: {
      bays: [],
      mechanics: [
        { id: 'm1', name: 'Lukas Hofer', isActive: true },
        { id: 'm2', name: 'Florian Brandl', isActive: true },
      ],
    },
  }),
}))

function renderGrid(overrides: { bookings?: ReturnType<typeof plannerBooking>[]; away?: boolean; dayPart?: 'MORNING' | 'AFTERNOON' } = {}) {
  render(
    <MemoryRouter>
      <PlannerMechanicWeekGrid
        dates={['2026-08-21']}
        timezone="Europe/Vienna"
        openings={[{ weekday: 5, isClosed: false, openTime: '07:30', closeTime: '17:00' }]}
        holidays={[]}
        bookings={overrides.bookings ?? []}
        employeesAway={
          overrides.away ? [{ employeeId: 'm2', name: 'Florian Brandl', startOn: '2026-08-21', endOn: '2026-08-21', leaveId: 'l1', dayPart: overrides.dayPart }] : []
        }
        onShowDay={() => undefined}
      />
    </MemoryRouter>,
  )
}

describe('PlannerMechanicWeekGrid', () => {
  it('shows one row per mechanic plus "Ohne Mechaniker", also for a mechanic without orders (empty)', () => {
    renderGrid()
    expect(screen.getByTestId('planner-mechanic-row-m1')).toHaveTextContent('Lukas Hofer')
    expect(screen.getByTestId('planner-mechanic-row-m2')).toHaveTextContent('Florian Brandl')
    expect(screen.getByTestId('planner-mechanic-row-none')).toHaveTextContent('Ohne Mechaniker')
  })

  it('places orders in the mechanic row, sums hours, and puts unassigned orders in the last row', () => {
    renderGrid({
      bookings: [
        plannerBooking('0001', '08:00', '10:00', { mechanicId: 'm1', mechanicName: 'Lukas Hofer' }),
        plannerBooking('0002', '11:00', '12:30', { mechanicId: 'm1', mechanicName: 'Lukas Hofer' }),
        plannerBooking('0003', '08:00', '09:00'),
      ],
    })
    const cell = screen.getByTestId('planner-mechanic-cell-m1__2026-08-21')
    expect(within(cell).getAllByTestId(/^planner-booking-/)).toHaveLength(2)
    expect(screen.getByTestId('planner-mechanic-hours-m1__2026-08-21')).toHaveTextContent('3,5 h')
    expect(within(screen.getByTestId('planner-mechanic-cell-none__2026-08-21')).getByTestId('planner-booking-0003')).toBeInTheDocument()
    expect(screen.getByTestId('planner-mechanic-initials-0001')).toHaveTextContent('LH')
  })

  it('names the half day of a half-day leave (AUT-3083)', () => {
    renderGrid({ away: true, dayPart: 'MORNING' })
    expect(screen.getByTestId('planner-mechanic-cell-m2__2026-08-21')).toHaveTextContent('Abwesend (Vormittag)')
  })

  it('greys out the cell of an absent mechanic', () => {
    renderGrid({ away: true })
    const cell = screen.getByTestId('planner-mechanic-cell-m2__2026-08-21')
    expect(cell).toHaveAttribute('data-away', 'true')
    expect(cell).toHaveTextContent('Abwesend')
    expect(screen.getByTestId('planner-mechanic-cell-m1__2026-08-21')).not.toHaveAttribute('data-away')
  })
})
