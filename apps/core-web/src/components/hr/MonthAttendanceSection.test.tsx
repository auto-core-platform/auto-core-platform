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
vi.mock('@/api/employees', () => ({ useEmployees: () => ({ data: { data: [] } }) }))

const total = (day: string, workMinutes: number, incomplete = false, doctorMinutes = 0) => ({
  employeeId: 'anna', day, workMinutes, pauseMinutes: 30, doctorMinutes, incomplete,
})

function LocationProbe() {
  return <output data-testid='search'>{useLocation().search}</output>
}

function renderSection(onOpenDay = vi.fn(), url = '/hr/clock?view=month&month=2026-08') {
  render(
    <MemoryRouter initialEntries={[url]}>
      <MonthAttendanceSection today='2026-09-15' timezone='Europe/Vienna' employeeNames={new Map([['anna', 'Anna Leiter'], ['bernd', 'Bernd Mechaniker']])} onOpenDay={onOpenDay} />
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

  it('WHEN a day has events THEN clock-in and clock-out times and doctor time show', () => {
    api.events.mockReturnValue([
      { id: 'e1', employeeId: 'anna', type: 'CLOCK_IN', occurredAt: '2026-08-03T05:20:00Z', voided: false },
      { id: 'e2', employeeId: 'anna', type: 'CLOCK_OUT', occurredAt: '2026-08-03T15:00:00Z', voided: false },
    ])
    api.totals.mockReturnValue([total('2026-08-03', 480, false, 60)])
    renderSection(vi.fn(), '/hr/clock?view=month&month=2026-08&details=anna')
    expect(dayTexts()).toEqual([expect.stringContaining('Kommen 07:20Gehen 17:00Arbeitszeit 8:00Pause 0:30Arzt 1:00')])
  })

  it('WHEN a shift is still running today THEN the day shows no status', () => {
    api.events.mockReturnValue([{ id: 'e1', employeeId: 'anna', type: 'CLOCK_IN', occurredAt: '2026-09-15T06:00:00Z', voided: false }])
    api.totals.mockReturnValue([total('2026-09-15', 120)])
    renderSection(vi.fn(), '/hr/clock?view=month&details=anna')
    expect(dayTexts()).toEqual([expect.stringMatching(/^15\.09\.2026Kommen 08:00Gehen –/)])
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
