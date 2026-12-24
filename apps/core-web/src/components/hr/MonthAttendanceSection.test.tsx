import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import { accessForRole } from '@/access/test-access'
import { MonthAttendanceSection } from './MonthAttendanceSection'

const ANNA = '11111111-1111-4111-8111-111111111111'

const apiMocks = vi.hoisted(() => ({
  useHrAttendance: vi.fn(),
  useHrAttendanceDayTotals: vi.fn(),
  useHrAttendanceCalendar: vi.fn(),
  downloadCsv: vi.fn(),
}))

vi.mock('@/api/hr', () => ({
  useHrAttendance: apiMocks.useHrAttendance,
  useHrAttendanceDayTotals: apiMocks.useHrAttendanceDayTotals,
  useHrAttendanceCalendar: apiMocks.useHrAttendanceCalendar,
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/employees', () => ({ useEmployees: () => ({ data: { data: [] } }) }))
vi.mock('@/lib/csv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/csv')>()),
  downloadCsv: apiMocks.downloadCsv,
}))

const result = (data: unknown, extra = {}) => ({ data, isLoading: false, error: null, ...extra })

const renderSection = () =>
  render(
    <MemoryRouter initialEntries={['/hr/clock?view=month&month=2026-11']}>
      <MonthAttendanceSection today='2026-12-20' timezone='Europe/Vienna' employeeNames={new Map([[ANNA, 'Anna Leiter']])} onOpenDay={vi.fn()} />
    </MemoryRouter>,
  )

describe('MonthAttendanceSection payroll data (AUT-3015)', () => {
  beforeEach(() => {
    apiMocks.useHrAttendance.mockReturnValue(result([]))
    apiMocks.useHrAttendanceDayTotals.mockReturnValue(result([]))
    apiMocks.useHrAttendanceCalendar.mockReturnValue(
      result([{ employeeId: ANNA, day: '2026-11-03', absences: [{ type: 'VACATION', minutes: 480 }], holidayName: null, expectedWork: true }]),
    )
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('shows the absence type in the month and every day in the day list', () => {
    renderSection()

    expect(screen.getAllByText('Urlaub 1').length).toBeGreaterThan(0)
    fireEvent.click(screen.getAllByRole('button', { name: 'Tage von Anna Leiter anzeigen' })[0])

    const dialog = screen.getByRole('dialog', { name: 'Tage: Anna Leiter' })
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(30)
    expect(within(dialog).getByTestId('month-day-2026-11-03')).toHaveTextContent('Urlaub')
    expect(within(dialog).getByTestId('month-day-2026-11-04')).not.toHaveTextContent('Urlaub')
  })

  const withShift = (running: boolean) => {
    const shift = { startAt: '2026-11-03T06:00:00Z', endAt: running ? null : '2026-11-03T07:00:00Z', workMinutes: 60, pauseMinutes: 0, doctorMinutes: 0, running }
    apiMocks.useHrAttendanceCalendar.mockReturnValue(result([]))
    apiMocks.useHrAttendanceDayTotals.mockReturnValue(
      result([{ employeeId: ANNA, day: '2026-11-03', workMinutes: 60, pauseMinutes: 0, doctorMinutes: 0, nightMinutes: 0, breakMissing: false, incomplete: false, shifts: [shift] }]),
    )
    renderSection()
  }

  it('marks the employee and leaves the day out of the total while a shift runs (AUT-3016)', () => {
    withShift(true)
    expect(screen.getAllByText(deHr.clock.month.csv.running).length).toBeGreaterThan(0)
    expect(screen.queryByText('1:00')).not.toBeInTheDocument()
  })

  it('has no running mark and counts the day once the shift is closed (AUT-3016)', () => {
    withShift(false)
    expect(screen.queryByText(deHr.clock.month.csv.running)).not.toBeInTheDocument()
    expect(screen.getAllByText('1:00').length).toBeGreaterThan(0)
  })

  it('runs an export opened from Cmd+K with ?action=', async () => {
    render(
      <MemoryRouter initialEntries={['/hr/clock?view=month&month=2026-11&action=hrAttendance.exportMonthTotalsCsv']}>
        <MonthAttendanceSection today='2026-12-20' timezone='Europe/Vienna' employeeNames={new Map([[ANNA, 'Anna Leiter']])} onOpenDay={vi.fn()} />
      </MemoryRouter>,
    )

    await waitFor(() => expect(apiMocks.downloadCsv).toHaveBeenCalledTimes(1))
    expect(apiMocks.downloadCsv.mock.calls[0][1]).toBe('anwesenheit_summen_2026-11.csv')
  })

  it('keeps the focus on "Tage" after the day list is closed', async () => {
    renderSection()
    const button = screen.getAllByRole('button', { name: 'Tage von Anna Leiter anzeigen' })[0]
    button.focus()
    fireEvent.click(button)

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(button).toHaveFocus())
    expect(button).toBeInTheDocument()
  })

  it('downloads the daily file and the totals file', () => {
    renderSection()

    fireEvent.click(screen.getByRole('button', { name: deHr.clock.month.export }))
    fireEvent.click(screen.getByRole('button', { name: deHr.clock.month.exportTotals }))

    expect(apiMocks.downloadCsv.mock.calls.map((call) => call[1])).toEqual(['anwesenheit_monat_2026-11.csv', 'anwesenheit_summen_2026-11.csv'])
    expect(apiMocks.downloadCsv.mock.calls[0][0].split('\r\n')).toHaveLength(31)
  })

  it('disables both exports for a month without bookings and absences', () => {
    apiMocks.useHrAttendanceCalendar.mockReturnValue(result([]))
    renderSection()

    expect(screen.getByRole('button', { name: deHr.clock.month.export })).toBeDisabled()
    expect(screen.getByRole('button', { name: deHr.clock.month.exportTotals })).toBeDisabled()
  })

  it('shows an error instead of an incomplete table when absences and holidays fail to load', () => {
    apiMocks.useHrAttendanceCalendar.mockReturnValue(result(undefined, { error: new Error('kaputt') }))
    renderSection()

    expect(screen.getByRole('alert')).toHaveTextContent(deHr.clock.attendanceUnavailable)
    expect(screen.getByRole('button', { name: deHr.clock.month.export })).toBeDisabled()
  })
})
