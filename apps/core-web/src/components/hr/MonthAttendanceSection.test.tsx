import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MonthAttendanceSection } from './MonthAttendanceSection'
import { changeUiLanguage } from '@/lib/i18n'

const api = vi.hoisted(() => ({ events: vi.fn(), totals: vi.fn() }))
vi.mock('@/api/hr', () => ({
  useHrAttendance: () => ({ data: api.events(), isLoading: false, error: null }),
  useHrAttendanceDayTotals: () => ({ data: api.totals(), isLoading: false, error: null }),
}))

const total = (day: string, workMinutes: number, incomplete = false, doctorMinutes = 0, shifts: object[] = []) => ({
  employeeId: 'anna', day, workMinutes, pauseMinutes: 30, doctorMinutes, incomplete, breakMissing: false, shifts,
})
const shift = (startAt: string, endAt: string | null, running = false) => ({ startAt, endAt, workMinutes: 60, pauseMinutes: 0, doctorMinutes: 0, running })

function LocationProbe() {
  return <output data-testid='search'>{useLocation().search}</output>
}

const staff = new Map([['anna', 'Anna Leiter'], ['bernd', 'Bernd Mechaniker']])

function renderSection(onOpenDay = vi.fn(), url = '/hr/clock?view=month&month=2026-08') {
  render(
    <MemoryRouter initialEntries={[url]}>
      <MonthAttendanceSection today='2026-09-15' timezone='Europe/Vienna' employeeNames={staff} knownNames={staff} onOpenDay={onOpenDay} />
      <LocationProbe />
    </MemoryRouter>,
  )
  return onOpenDay
}

const dayTexts = () => screen.getAllByTestId('month-day').map((day) => day.textContent)

describe('MonthAttendanceSection days (AUT-3017)', () => {
  beforeEach(async () => {
    await changeUiLanguage('de')
    api.events.mockReturnValue([])
    api.totals.mockReturnValue([total('2026-08-03', 480), total('2026-08-04', 120, true), total('2026-08-05', 300, true)])
  })
  afterEach(cleanup)

  it('WHEN a name is clicked THEN all days show, incomplete first, and add up to the row', () => {
    renderSection()
    expect(screen.queryByTestId('month-day')).not.toBeInTheDocument()

    const toggle = screen.getByRole('button', { name: 'Anna Leiter' })
    fireEvent.click(toggle)

    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('list', { name: 'Tage von Anna Leiter' })).toBeInTheDocument()
    expect(dayTexts()).toEqual([
      expect.stringMatching(/^04\.08\.2026UnvollständigKommen –Gehen –Arbeitszeit 2:00Pause 0:30$/),
      expect.stringMatching(/^05\.08\.2026Unvollständig.*Arbeitszeit 5:00/),
      expect.stringMatching(/^03\.08\.2026Kommen.*Arbeitszeit 8:00/),
    ])
    // 2:00 + 5:00 + 8:00 and 3 × 0:30 are the sums of the employee's row.
    const row = screen.getByRole('button', { name: 'Anna Leiter' }).closest('tr') as HTMLElement
    expect(within(row).getByText('15:00')).toBeInTheDocument()
    expect(within(row).getByText('1:30')).toBeInTheDocument()

    fireEvent.click(toggle)
    expect(screen.queryByTestId('month-day')).not.toBeInTheDocument()
  })

  it('AUT-3018: WHEN there is no day view to open THEN the expanded days show but are not clickable', () => {
    render(
      <MemoryRouter initialEntries={['/hr/clock?view=month&month=2026-08']}>
        <MonthAttendanceSection today='2026-09-15' timezone='Europe/Vienna' employeeNames={staff} knownNames={staff} />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Anna Leiter' }))
    expect(dayTexts()).toHaveLength(3)
    expect(screen.queryByRole('button', { name: /^05\.08\.2026/ })).not.toBeInTheDocument()
  })

  it('WHEN a day is clicked THEN exactly that employee and day open', () => {
    const onOpenDay = renderSection()
    fireEvent.click(screen.getByRole('button', { name: 'Anna Leiter' }))
    fireEvent.click(screen.getByRole('button', { name: /^05\.08\.2026/ }))
    expect(onOpenDay).toHaveBeenCalledExactlyOnceWith('anna', '2026-08-05')
  })

  it('WHEN a row is expanded THEN the URL keeps it next to the month, so Back restores it', () => {
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: 'Anna Leiter' }))
    expect(screen.getByTestId('search')).toHaveTextContent('?view=month&month=2026-08&details=anna')
    cleanup()
    renderSection(vi.fn(), '/hr/clock?view=month&month=2026-08&details=anna')
    expect(dayTexts()).toHaveLength(3)
  })

  it('WHEN a day has two shifts THEN both show with their times, then the day totals', () => {
    api.totals.mockReturnValue([total('2026-08-03', 480, false, 60, [
      shift('2026-08-03T05:20:00Z', '2026-08-03T10:00:00Z'),
      shift('2026-08-03T11:00:00Z', '2026-08-03T15:00:00Z'),
    ])])
    renderSection(vi.fn(), '/hr/clock?view=month&month=2026-08&details=anna')
    expect(dayTexts()).toEqual([expect.stringContaining('Kommen 07:20Gehen 12:00Kommen 13:00Gehen 17:00Arbeitszeit 8:00Pause 0:30Arzt 1:00')])
  })

  it('WHEN a shift is still running today THEN the day is marked and shows no minutes', () => {
    api.totals.mockReturnValue([total('2026-09-15', 120, false, 0, [shift('2026-09-15T06:00:00Z', null, true)])])
    renderSection(vi.fn(), '/hr/clock?view=month&details=anna')
    expect(dayTexts()).toEqual(['15.09.2026läuft nochKommen 08:00Gehen –'])
  })

  it('WHEN an employee has no days THEN the expanded row says so', () => {
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: 'Bernd Mechaniker' }))
    expect(screen.getByText('Keine Einträge in diesem Monat')).toBeInTheDocument()
  })

  it('WHEN the language is English THEN the expanded days are translated', async () => {
    await changeUiLanguage('en')
    renderSection(vi.fn(), '/hr/clock?view=month&month=2026-08&details=anna')
    expect(screen.getByRole('list', { name: 'Days of Anna Leiter' })).toBeInTheDocument()
    expect(dayTexts()[1]).toContain('IncompleteIn –Out –')
    expect(dayTexts()[2]).toContain('2026In –Out –')
  })
})

describe('MonthAttendanceSection (AUT-3016)', () => {
  beforeEach(async () => {
    await changeUiLanguage('de')
    api.events.mockReturnValue([])
  })
  afterEach(cleanup)

  const renderWithShift = (running: boolean) => {
    api.totals.mockReturnValue([total('2026-08-03', 60, false, 0, [shift('2026-08-03T06:00:00Z', running ? null : '2026-08-03T07:00:00Z', running)])])
    renderSection()
  }

  it('WHEN a shift still runs THEN the table marks the employee and leaves the day out of the total', () => {
    renderWithShift(true)
    expect(screen.getAllByText('läuft noch').length).toBeGreaterThan(0)
    expect(screen.queryByText('1:00')).not.toBeInTheDocument()
  })

  it('WHEN no shift runs THEN the table has no running mark and counts the day', () => {
    renderWithShift(false)
    expect(screen.queryByText('läuft noch')).not.toBeInTheDocument()
    expect(screen.getAllByText('1:00').length).toBeGreaterThan(0)
  })
})
