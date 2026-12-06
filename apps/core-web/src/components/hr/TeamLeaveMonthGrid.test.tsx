import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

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

  it('opens the booking detail from a booked cell by click and keyboard, also when read-only', () => {
    const onBookedCellClick = vi.fn()

    render(
      <TeamLeaveMonthGrid
        month='2026-08'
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

    screen.getByTestId('leave-cell-employee-1-2026-08-03').focus()
    expect(screen.getByTestId('leave-cell-employee-1-2026-08-03')).toHaveFocus()
  })
})
