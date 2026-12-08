import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { TeamLeaveMonthGrid } from './TeamLeaveMonthGrid'

registerGermanUiForTests()

const employees = [
  { id: 'employee-1', name: 'Ada Lovelace', role: 'SERVICE_ADVISOR' as const },
  { id: 'employee-2', name: 'Grace Hopper', role: 'MECHANIC' as const },
]

const bookedLeave = {
  id: 'leave-1',
  employeeId: 'employee-1',
  startOn: '2026-08-03',
  endOn: '2026-08-04',
  status: 'BOOKED' as const,
  minutesCharged: 1030,
  note: null,
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('TeamLeaveMonthGrid', () => {
  it('renders booked cells with StatusBadge and opens empty manager cells', () => {
    const onEmptyCellClick = vi.fn()

    render(
      <TeamLeaveMonthGrid
        month='2026-08'
        today='2026-08-03'
        employees={employees}
        leaveRequests={[bookedLeave]}
        canBook
        onEmptyCellClick={onEmptyCellClick}
        onBookedCellClick={vi.fn()}
      />,
    )

    expect(screen.getAllByText('Gebucht')).toHaveLength(2)
    const bookedCell = screen.getByTestId('leave-cell-employee-1-2026-08-03')
    expect(bookedCell).toHaveTextContent('Gebucht')
    expect(bookedCell).toHaveAccessibleName(
      deHr.leave.grid.cellAria
        .replace('{{name}}', 'Ada Lovelace')
        .replace('{{date}}', '2026-08-03')
        .replace('{{status}}', 'Gebucht'),
    )

    fireEvent.click(screen.getByTestId('leave-cell-employee-2-2026-08-05'))

    expect(onEmptyCellClick).toHaveBeenCalledWith('employee-2', '2026-08-05')
  })

  it('keeps empty cells read-only for SALES', () => {
    const onEmptyCellClick = vi.fn()

    render(
      <TeamLeaveMonthGrid
        month='2026-08'
        today='2026-08-03'
        employees={employees}
        leaveRequests={[]}
        canBook={false}
        onEmptyCellClick={onEmptyCellClick}
        onBookedCellClick={vi.fn()}
      />,
    )

    expect(screen.getByTestId('leave-cell-employee-1-2026-08-05')).not.toHaveAttribute('role', 'button')
    fireEvent.click(screen.getByTestId('leave-cell-employee-1-2026-08-05'))

    expect(onEmptyCellClick).not.toHaveBeenCalled()
  })

  it('opens the booking detail from a booked cell as a native button, also when read-only', () => {
    const onBookedCellClick = vi.fn()

    render(
      <TeamLeaveMonthGrid
        month='2026-08'
        today='2026-08-03'
        employees={employees}
        leaveRequests={[bookedLeave]}
        canBook={false}
        onEmptyCellClick={vi.fn()}
        onBookedCellClick={onBookedCellClick}
      />,
    )

    const bookedCell = screen.getByRole('button', { name: /Ada Lovelace, 2026-08-04/ })
    expect(bookedCell.tagName).toBe('BUTTON')
    fireEvent.click(bookedCell)
    expect(onBookedCellClick).toHaveBeenCalledWith(bookedLeave)

    expect(bookedCell).toHaveAttribute('type', 'button')
  })

  describe('compact (below lg) week view', () => {
    const originalMatchMedia = window.matchMedia
    beforeEach(() => {
      window.matchMedia = ((query: string) => ({
        matches: true,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })) as unknown as typeof window.matchMedia
    })
    afterEach(() => {
      window.matchMedia = originalMatchMedia
    })

    const renderWeek = (today: string, props: Partial<ComponentProps<typeof TeamLeaveMonthGrid>> = {}) =>
      render(
        <TeamLeaveMonthGrid
          month='2026-12'
          today={today}
          employees={employees}
          leaveRequests={[{ ...bookedLeave, startOn: '2026-12-21', endOn: '2026-12-22' }]}
          canBook
          onEmptyCellClick={vi.fn()}
          onBookedCellClick={vi.fn()}
          {...props}
        />,
      )

    it('opens on the current week with 7 days and no horizontal grid', () => {
      renderWeek('2026-12-23')

      expect(screen.queryByTestId('team-leave-month-grid')).toBeNull()
      expect(screen.getByTestId('team-leave-week-range')).toHaveTextContent('Woche 21.–27.')
      expect(screen.getByTestId('leave-cell-employee-1-2026-12-21')).toHaveTextContent('Gebucht')
      expect(screen.getByTestId('leave-cell-employee-1-2026-12-27')).toBeInTheDocument()
      expect(screen.queryByTestId('leave-cell-employee-1-2026-12-28')).toBeNull()
    })

    it('starts at the first week when today is outside the month and pages weeks', () => {
      renderWeek('2027-02-01')

      expect(screen.getByTestId('team-leave-week-range')).toHaveTextContent('Woche 1.–6.')
      expect(screen.getByRole('button', { name: 'Vorherige Woche' })).toBeDisabled()
      fireEvent.click(screen.getByRole('button', { name: 'Nächste Woche' }))
      expect(screen.getByTestId('team-leave-week-range')).toHaveTextContent('Woche 7.–13.')
    })

    it('shows an empty week and keeps read-only cells inert', () => {
      const onEmptyCellClick = vi.fn()
      renderWeek('2026-12-08', { leaveRequests: [], canBook: false, onEmptyCellClick })

      expect(screen.queryByText('Gebucht')).toBeNull()
      fireEvent.click(screen.getByTestId('leave-cell-employee-1-2026-12-08'))
      expect(onEmptyCellClick).not.toHaveBeenCalled()
    })

    it('opens the booking detail and the booking sheet from week cells', () => {
      const onBookedCellClick = vi.fn()
      const onEmptyCellClick = vi.fn()
      renderWeek('2026-12-21', { onBookedCellClick, onEmptyCellClick })

      fireEvent.click(screen.getByTestId('leave-cell-employee-1-2026-12-21'))
      expect(onBookedCellClick).toHaveBeenCalledWith(
        expect.objectContaining({ id: bookedLeave.id, startOn: '2026-12-21' }),
      )
      fireEvent.click(screen.getByTestId('leave-cell-employee-2-2026-12-23'))
      expect(onEmptyCellClick).toHaveBeenCalledWith('employee-2', '2026-12-23')
    })
  })
})
