import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import { changeUiLanguage } from '@/lib/i18n'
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
        .replace('{{date}}', 'Montag, 3. August 2026')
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

  it('opens the booking detail from a booked cell as a native button, also when read-only', () => {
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

    const bookedCell = screen.getByRole('button', { name: /Ada Lovelace, Dienstag, 4. August 2026/ })
    expect(bookedCell.tagName).toBe('BUTTON')
    fireEvent.click(bookedCell)
    expect(onBookedCellClick).toHaveBeenCalledWith(bookedLeave)

    expect(bookedCell).toHaveAttribute('type', 'button')
  })

  it('shows weekday abbreviations, marks weekends, holidays and today, and names holidays in the tooltip', () => {
    render(
      <TeamLeaveMonthGrid
        month='2026-12'
        employees={employees}
        leaveRequests={[]}
        canBook
        holidays={[{ name: 'Christtag', observedOn: '2020-12-25', repeatsAnnually: true }]}
        today='2026-12-14'
        onEmptyCellClick={vi.fn()}
        onBookedCellClick={vi.fn()}
      />,
    )

    expect(screen.getByTestId('leave-head-2026-12-14')).toHaveTextContent('Mo14')
    expect(screen.getByTestId('leave-head-2026-12-14')).toHaveAttribute('data-today', 'true')
    expect(screen.getByTestId('leave-head-2026-12-12')).toHaveTextContent('Sa12')
    expect(screen.getByTestId('leave-head-2026-12-12')).toHaveAttribute('data-off', 'true')
    expect(screen.getByTestId('leave-head-2026-12-15')).not.toHaveAttribute('data-off')
    expect(screen.getByTestId('leave-head-2026-12-25')).toHaveAttribute('title', 'Christtag')
    expect(screen.getByTestId('leave-head-2026-12-25')).toHaveAttribute('data-off', 'true')
    expect(screen.getByTestId('leave-cell-employee-1-2026-12-25')).toHaveAttribute('title', 'Christtag')
    expect(screen.getByTestId('leave-cell-employee-1-2026-12-14')).toHaveAccessibleName(
      'Urlaub buchen für Ada Lovelace am Montag, 14. Dezember 2026',
    )
  })

  it('renders without holidays (empty state) and without booking rights', () => {
    render(
      <TeamLeaveMonthGrid
        month='2026-12'
        employees={employees}
        leaveRequests={[]}
        canBook={false}
        onEmptyCellClick={vi.fn()}
        onBookedCellClick={vi.fn()}
      />,
    )

    expect(screen.getByTestId('leave-head-2026-12-01')).toHaveTextContent('Di1')
    expect(screen.getByTestId('leave-head-2026-12-01')).not.toHaveAttribute('data-today')
    expect(screen.getByTestId('leave-cell-employee-1-2026-12-05')).not.toHaveAttribute('title')
  })

  it.each([
    ['de', 'Mo14', /Urlaub buchen für Ada Lovelace am Montag, 14\. Dezember 2026/],
    ['en', 'Mon14', /Book leave for Ada Lovelace on Monday,? 14 December 2026/],
  ])('localizes the weekday label and the cell aria-label (%s)', async (language, headText, ariaPattern) => {
    await changeUiLanguage(language as 'de' | 'en')
    render(
      <TeamLeaveMonthGrid
        month='2026-12'
        employees={employees}
        leaveRequests={[]}
        canBook
        onEmptyCellClick={vi.fn()}
        onBookedCellClick={vi.fn()}
      />,
    )

    expect(await screen.findByTestId('leave-head-2026-12-14')).toHaveTextContent(headText)
    expect(screen.getByTestId('leave-cell-employee-1-2026-12-14').getAttribute('aria-label')).toMatch(ariaPattern)
  })

  it('greys out closed holidays but not holidays on which the workshop stays open', () => {
    render(
      <TeamLeaveMonthGrid
        month='2026-12'
        employees={employees}
        leaveRequests={[]}
        canBook
        holidays={[
          { name: 'Christtag', observedOn: '2026-12-25', repeatsAnnually: false, isClosed: true },
          { name: 'Halber Tag', observedOn: '2026-12-24', repeatsAnnually: false, isClosed: false },
        ]}
        onEmptyCellClick={vi.fn()}
        onBookedCellClick={vi.fn()}
      />,
    )

    expect(screen.getByTestId('leave-head-2026-12-25')).toHaveAttribute('data-off', 'true')
    expect(screen.getByTestId('leave-head-2026-12-24')).not.toHaveAttribute('data-off')
    expect(screen.getByTestId('leave-head-2026-12-24')).toHaveAttribute('title', 'Halber Tag')
  })
})
