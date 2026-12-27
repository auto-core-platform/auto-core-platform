import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
  leaveType: 'VACATION' as const,
  minutesCharged: 1030,
  dayPart: 'FULL' as const,
  note: null,
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('TeamLeaveMonthGrid', () => {
  it('AUT-1425: shows an open request hatched with the label "Beantragt" and keeps rejected ones out', () => {
    render(
      <TeamLeaveMonthGrid
        month='2026-08'
        today='2026-08-03'
        employees={employees}
        leaveRequests={[
          { ...bookedLeave, status: 'REQUESTED' as const },
          { ...bookedLeave, id: 'leave-2', employeeId: 'employee-2', status: 'REJECTED' as const },
        ]}
        canBook
        onEmptyCellClick={vi.fn()}
        onBookedCellClick={vi.fn()}
      />,
    )

    const requested = screen.getByTestId('leave-cell-employee-1-2026-08-03')
    expect(requested).toHaveAttribute('data-status', 'REQUESTED')
    expect(requested).toHaveTextContent('Beantragt')
    expect(requested.className).toContain('repeating-linear-gradient')
    expect(screen.queryByTestId('leave-bar-label-employee-2-2026-08-03')).toBeNull()
  })

  it('AUT-3088: shows sick leave inside vacation on its days and ends the vacation bar there', () => {
    const vacation = { ...bookedLeave, startOn: '2026-08-03', endOn: '2026-08-07' }
    render(
      <TeamLeaveMonthGrid
        month='2026-08'
        today='2026-08-03'
        employees={employees}
        leaveRequests={[vacation, { ...bookedLeave, id: 'sick', leaveType: 'SICK' as const, startOn: '2026-08-05', endOn: '2026-08-06' }]}
        canBook
        onEmptyCellClick={vi.fn()}
        onBookedCellClick={vi.fn()}
      />,
    )

    expect(screen.getByTestId('leave-bar-label-employee-1-2026-08-03')).toHaveStyle({ width: '200%' })
    expect(screen.getByTestId('leave-bar-label-employee-1-2026-08-05')).toHaveStyle({ width: '200%' })
    expect(screen.getByTestId('leave-bar-label-employee-1-2026-08-05')).not.toHaveTextContent('Urlaub')
  })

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

    // One continuous bar: a single label on the first day, colour only on the following days.
    expect(screen.getAllByText('Urlaub')).toHaveLength(1)
    expect(screen.getByTestId('leave-bar-label-employee-1-2026-08-03')).toHaveStyle({ width: '200%' })
    expect(screen.getByTestId('leave-cell-employee-1-2026-08-04')).toHaveTextContent('')
    const bookedCell = screen.getByTestId('leave-cell-employee-1-2026-08-03')
    expect(bookedCell).toHaveTextContent('Urlaub')
    expect(bookedCell).toHaveAccessibleName(
      deHr.leave.grid.cellAria
        .replace('{{name}}', 'Ada Lovelace')
        .replace('{{date}}', 'Montag, 3. August 2026')
        .replace('{{status}}', 'Urlaub'),
    )

    fireEvent.click(screen.getByTestId('leave-cell-employee-2-2026-08-05'))

    expect(onEmptyCellClick).toHaveBeenCalledWith('employee-2', '2026-08-05')
  })

  it.each([
    ['SICK', 'Krank', 'Krankenstand', 'text-destructive'],
    ['TIME_OFF_IN_LIEU', 'ZA', 'Zeitausgleich', 'text-info'],
    ['SPECIAL', 'Sond.', 'Sonderurlaub', 'text-warning'],
    ['VOCATIONAL_SCHOOL', 'BS', 'Berufsschule', 'text-info'],
    ['OTHER', 'Sonst.', 'Sonstiges', 'text-muted-foreground'],
    ['ABSENT', 'Abw.', 'Abwesend', 'text-muted-foreground'],
  ] as const)('AUT-1433: colours a %s booking, short label %s, full name %s in the aria label', (leaveType, shortLabel, label, tone) => {
    render(
      <TeamLeaveMonthGrid
        month='2026-08'
        today='2026-08-03'
        employees={employees}
        leaveRequests={[{ ...bookedLeave, leaveType }]}
        canBook
        onEmptyCellClick={vi.fn()}
        onBookedCellClick={vi.fn()}
      />,
    )

    const cell = screen.getByTestId('leave-cell-employee-1-2026-08-03')
    expect(cell).toHaveTextContent(shortLabel)
    expect(cell.className).toContain(tone)
    expect(cell).toHaveAccessibleName(expect.stringContaining(label))
  })

  it('shows a single-day booking as colour only and clips a booking running past month end to the visible days', () => {
    render(
      <TeamLeaveMonthGrid
        month='2026-08'
        employees={employees}
        leaveRequests={[
          { ...bookedLeave, id: 'one', startOn: '2026-08-10', endOn: '2026-08-10' },
          { ...bookedLeave, id: 'two', employeeId: 'employee-2', startOn: '2026-08-30', endOn: '2026-09-05' },
        ]}
        canBook
        onEmptyCellClick={vi.fn()}
        onBookedCellClick={vi.fn()}
      />,
    )

    expect(screen.queryByTestId('leave-bar-label-employee-1-2026-08-10')).toBeNull()
    expect(screen.getByTestId('leave-cell-employee-1-2026-08-10')).toHaveAttribute('data-booking-bar', 'true')
    expect(screen.getByTestId('leave-bar-label-employee-2-2026-08-30')).toHaveStyle({ width: '200%' })
  })

  it('AUT-1436: draws a half-day booking as the left or right half of the cell', () => {
    render(
      <TeamLeaveMonthGrid
        month='2026-08'
        today='2026-08-03'
        employees={employees}
        leaveRequests={[
          { ...bookedLeave, startOn: '2026-08-03', endOn: '2026-08-03', dayPart: 'MORNING' as const, minutesCharged: 255 },
          { ...bookedLeave, id: 'leave-2', startOn: '2026-08-05', endOn: '2026-08-05', dayPart: 'AFTERNOON' as const, minutesCharged: 255 },
        ]}
        canBook
        onEmptyCellClick={vi.fn()}
        onBookedCellClick={vi.fn()}
      />,
    )

    const morning = screen.getByTestId('leave-cell-employee-1-2026-08-03')
    expect(morning).toHaveAttribute('data-day-part', 'MORNING')
    expect(screen.getByTestId('leave-half-fill-employee-1-2026-08-03').className).toContain('left-0')
    expect(morning.className).not.toContain('clip-path')
    expect(morning).toHaveAccessibleName(/Vormittag/)
    expect(screen.getByTestId('leave-half-fill-employee-1-2026-08-05').className).toContain('right-0')
  })

  it('keeps empty cells read-only for SALES', () => {
    const onEmptyCellClick = vi.fn()

    render(
      <TeamLeaveMonthGrid
        month='2026-08'
        today='2026-08-03'
        employees={[{ ...employees[0], averageWorkdayMinutes: 480, remainingLeave: { minutes: 2160, year: 2026 } }]}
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

    const bookedCell = screen.getByRole('button', { name: /Ada Lovelace, Dienstag, 4. August 2026/ })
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
      expect(screen.getByTestId('leave-cell-employee-1-2026-12-21')).toHaveTextContent('Urlaub')
      expect(screen.getByTestId('leave-cell-employee-1-2026-12-27')).toBeInTheDocument()
      expect(screen.queryByTestId('leave-cell-employee-1-2026-12-28')).toBeNull()
    })

    it('AUT-2698: draws one bar per period with the label once and keeps the status in every cell name', () => {
      renderWeek('2026-12-21', { leaveRequests: [{ ...bookedLeave, startOn: '2026-12-21', endOn: '2026-12-24' }] })

      expect(screen.getAllByText('Urlaub')).toHaveLength(1)
      expect(screen.getByTestId('leave-bar-label-employee-1-2026-12-21')).toHaveTextContent('Urlaub')
      for (const day of ['21', '22', '23', '24']) {
        const cell = screen.getByTestId(`leave-cell-employee-1-2026-12-${day}`)
        expect(cell).toHaveAttribute('data-booking-bar', 'true')
        expect(cell).toHaveAccessibleName(expect.stringContaining('Urlaub'))
      }
    })

    it('AUT-2698: a booking with one day in the shown week keeps its labelled cell', () => {
      renderWeek('2026-12-21', { leaveRequests: [{ ...bookedLeave, startOn: '2026-12-27', endOn: '2026-12-28' }] })

      const cell = screen.getByTestId('leave-cell-employee-1-2026-12-27')
      expect(cell).not.toHaveAttribute('data-booking-bar')
      expect(cell).toHaveTextContent('Urlaub')
    })

    it('AUT-2698: a single-day booking keeps its labelled cell', () => {
      renderWeek('2026-12-21', { leaveRequests: [{ ...bookedLeave, startOn: '2026-12-21', endOn: '2026-12-21' }] })

      const cell = screen.getByTestId('leave-cell-employee-1-2026-12-21')
      expect(cell).not.toHaveAttribute('data-booking-bar')
      expect(cell).toHaveTextContent('Urlaub')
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

      expect(screen.queryByText('Urlaub')).toBeNull()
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
        employees={[{ ...employees[0], averageWorkdayMinutes: 480, remainingLeave: { minutes: 2160, year: 2026 } }]}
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

  it('AUT-1437: shows the remaining leave in days under the name for admins only', () => {
    const { rerender } = render(
      <TeamLeaveMonthGrid
        month='2026-12'
        today='2026-12-14'
        employees={[
          { ...employees[0], averageWorkdayMinutes: 480, remainingLeave: { minutes: 2160, year: 2026 } },
          { ...employees[1], averageWorkdayMinutes: 0, remainingLeave: { minutes: 960, year: 2026 } },
        ]}
        leaveRequests={[]}
        canBook
        onEmptyCellClick={vi.fn()}
        onBookedCellClick={vi.fn()}
      />,
    )

    expect(screen.getByTestId('leave-rest-employee-1')).toHaveTextContent('Rest 2026: ≈ 4,5 Tage')
    // Unknown workday length: minutes instead of a guessed number of days.
    expect(screen.getByTestId('leave-rest-employee-2')).toHaveTextContent('Rest 2026: 960 Min.')

    rerender(
      <TeamLeaveMonthGrid
        month='2026-12'
        today='2026-12-14'
        employees={[{ ...employees[0], averageWorkdayMinutes: 480, remainingLeave: { minutes: 2160, year: 2026 } }]}
        leaveRequests={[]}
        canBook={false}
        onEmptyCellClick={vi.fn()}
        onBookedCellClick={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('leave-rest-employee-1')).not.toBeInTheDocument()
  })

  it('AUT-3097: uses the leave type label as tooltip when note is null and shows note when present', () => {
    render(
      <TeamLeaveMonthGrid
        month='2026-08'
        today='2026-08-03'
        employees={employees}
        leaveRequests={[
          { ...bookedLeave, employeeId: 'employee-1', leaveType: 'SPECIAL', note: null },
          { ...bookedLeave, id: 'leave-2', employeeId: 'employee-2', leaveType: 'VACATION', note: 'Eigene Notiz' },
        ]}
        canBook={false}
        onEmptyCellClick={vi.fn()}
        onBookedCellClick={vi.fn()}
      />,
    )

    expect(screen.getByTestId('leave-cell-employee-1-2026-08-03')).toHaveAttribute('title', 'Sonderurlaub')
    expect(screen.getByTestId('leave-cell-employee-2-2026-08-03')).toHaveAttribute('title', 'Eigene Notiz')
  })
})
