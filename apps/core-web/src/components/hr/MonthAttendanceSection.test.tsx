import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import { accessForRole } from '@/access/test-access'
import { MonthAttendanceSection } from './MonthAttendanceSection'
import { changeUiLanguage } from '@/lib/i18n'

const api = vi.hoisted(() => ({ events: vi.fn(), totals: vi.fn(), calendar: vi.fn(), downloadCsv: vi.fn(), hints: vi.fn(() => [] as object[] | undefined), homeSites: vi.fn() }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'grz' } }) }))
vi.mock('@/api/hr', () => ({
  useHrAttendance: () => ({ data: api.events(), isLoading: false, error: null }),
  useHrAttendanceDayTotals: () => ({ data: api.totals(), isLoading: false, error: null }),
  useHrAttendanceCalendar: () => api.calendar(),
  useHrAttendanceHomeSites: () => api.homeSites(),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/lib/csv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/csv')>()),
  downloadCsv: api.downloadCsv,
}))
vi.mock('@/api/hr-attendance-rules', () => ({ useAttendanceHints: () => ({ data: api.hints(), error: null }) }))

const total = (day: string, workMinutes: number, incomplete = false, doctorMinutes = 0, shifts: object[] = []) => ({
  employeeId: 'anna', day, workMinutes, pauseMinutes: 30, doctorMinutes, nightMinutes: 0, incomplete, breakMissing: false, shifts,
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

const calendarResult = (data: unknown, error: Error | null = null) => ({ data, isLoading: false, error })
const calendarDay = (day: string, extra: object = {}) => ({ employeeId: 'anna', day, absences: [], holidayName: null, expectedWork: true, ...extra })
beforeEach(() => {
  api.calendar.mockReturnValue(calendarResult([]))
  api.downloadCsv.mockReset()
  api.homeSites.mockReturnValue({ data: { sites: [], employees: [] }, isLoading: false })
})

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

describe('MonthAttendanceSection payroll data (AUT-3015)', () => {
  const vacation = calendarDay('2026-08-03', { absences: [{ type: 'VACATION', minutes: 480 }] })

  beforeEach(async () => {
    await changeUiLanguage('de')
    api.events.mockReturnValue([])
    api.totals.mockReturnValue([])
    api.calendar.mockReturnValue(calendarResult([vacation]))
  })
  afterEach(cleanup)

  const exportButton = () => screen.getByRole('button', { name: deHr.clock.month.export })

  it('shows the absence type in the month and on the expanded day', () => {
    renderSection()
    expect(screen.getAllByText('Urlaub 1').length).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('button', { name: 'Anna Leiter' }))

    expect(dayTexts()).toEqual([expect.stringContaining('Urlaub')])
    expect(dayTexts()[0]).toContain('Abwesenheit 8:00')
  })

  it('marks work on a holiday, night hours and a day without booking on the expanded days', () => {
    api.totals.mockReturnValue([{ ...total('2026-08-09', 120), nightMinutes: 90 }])
    api.calendar.mockReturnValue(calendarResult([calendarDay('2026-08-09', { holidayName: 'Testfeiertag', expectedWork: false }), calendarDay('2026-08-10')]))
    renderSection(vi.fn(), '/hr/clock?view=month&month=2026-08&details=anna')

    const [sunday, missing] = dayTexts()
    expect(sunday).toContain('SonntagTestfeiertagArbeit am Feiertag')
    expect(sunday).toContain('20–6 Uhr 1:30')
    expect(missing).toContain('Keine Buchung')
    expect(dayTexts()).toHaveLength(2)
  })

  it('downloads the daily file and the totals file', () => {
    renderSection()

    fireEvent.click(exportButton())
    fireEvent.click(screen.getByRole('button', { name: deHr.clock.month.exportTotals }))

    expect(api.downloadCsv.mock.calls.map((call) => call[1])).toEqual(['anwesenheit_monat_2026-08.csv', 'anwesenheit_summen_2026-08.csv'])
  })

  it('runs an export opened from Cmd+K with ?action=', async () => {
    renderSection(vi.fn(), '/hr/clock?view=month&month=2026-08&action=hrAttendance.exportMonthTotalsCsv')

    await waitFor(() => expect(api.downloadCsv).toHaveBeenCalledTimes(1))
    expect(api.downloadCsv.mock.calls[0][1]).toBe('anwesenheit_summen_2026-08.csv')
  })

  it('WHEN the hints are still loading THEN ?action= waits and then exports with the configured break limit (AUT-3010)', async () => {
    api.downloadCsv.mockClear()
    api.hints.mockReturnValue(undefined)
    api.totals.mockReturnValue([total('2026-08-04', 600)])
    const url = '/hr/clock?view=month&month=2026-08&action=hrAttendance.exportMonthDaysCsv'
    const section = () => (
      <MemoryRouter initialEntries={[url]}>
        <MonthAttendanceSection today='2026-09-15' timezone='Europe/Vienna' employeeNames={staff} knownNames={staff} onOpenDay={vi.fn()} />
      </MemoryRouter>
    )
    const { rerender } = render(section())

    expect(exportButton()).toBeDisabled()
    expect(screen.getByRole('button', { name: deHr.clock.month.exportTotals })).toBeDisabled()
    expect(api.downloadCsv).not.toHaveBeenCalled()

    api.hints.mockReturnValue([{ employeeId: 'anna', weeks: [], hints: [{ kind: 'BREAK', day: '2026-08-04', actualMinutes: 30, limitMinutes: 45, weeks: null }] }])
    rerender(section())

    await waitFor(() => expect(api.downloadCsv).toHaveBeenCalledTimes(1))
    expect(api.downloadCsv.mock.calls[0][0]).toContain('Pause zu kurz: 0:30 von 0:45 h')
    api.hints.mockReturnValue([])
  })

  it('keeps the focus on the name when its days are opened and closed', () => {
    renderSection()
    const toggle = screen.getByRole('button', { name: 'Anna Leiter' })
    toggle.focus()

    fireEvent.click(toggle)
    expect(toggle).toHaveFocus()
    fireEvent.click(toggle)
    expect(toggle).toHaveFocus()
  })

  it('disables both exports for a month without bookings and absences', () => {
    api.calendar.mockReturnValue(calendarResult([]))
    renderSection()

    expect(exportButton()).toBeDisabled()
    expect(screen.getByRole('button', { name: deHr.clock.month.exportTotals })).toBeDisabled()
  })

  it('shows an error instead of an incomplete table when absences and holidays fail to load', () => {
    api.calendar.mockReturnValue(calendarResult(undefined, new Error('kaputt')))
    renderSection()

    expect(screen.getByRole('alert')).toHaveTextContent(deHr.clock.attendanceUnavailable)
    expect(exportButton()).toBeDisabled()
  })
})

describe('MonthAttendanceSection home site (AUT-3027)', () => {
  const sites = [{ id: 'main', name: 'Wien' }, { id: 'grz', name: 'Graz' }]
  const employees = [
    { employeeId: 'anna', siteId: 'main', siteName: 'Wien' },
    { employeeId: 'bernd', siteId: 'grz', siteName: 'Graz' },
  ]
  beforeEach(async () => {
    await changeUiLanguage('de')
    api.events.mockReturnValue([])
    api.totals.mockReturnValue([total('2026-08-03', 480), { ...total('2026-08-03', 480), employeeId: 'bernd' }])
    api.homeSites.mockReturnValue({ data: { sites, employees }, isLoading: false })
  })
  afterEach(cleanup)

  const person = (name: string) => screen.queryByRole('button', { name })
  const exportButton = () => screen.getByRole('button', { name: deHr.clock.month.export })
  const exportFiles = () => {
    fireEvent.click(exportButton())
    fireEvent.click(screen.getByRole('button', { name: deHr.clock.month.exportTotals }))
    return api.downloadCsv.mock.calls.map((call) => (call[0] as string).trim().split('\r\n'))
  }

  it('WHEN a site is filtered THEN the table and both CSVs hold only its people, with the site', () => {
    renderSection()

    expect(screen.getByRole('combobox', { name: 'Standort' })).toHaveTextContent('Graz')
    expect(person('Bernd Mechaniker')).toBeInTheDocument()
    expect(person('Anna Leiter')).not.toBeInTheDocument()
    for (const [header, ...lines] of exportFiles()) {
      expect(header).toMatch(/;Standort$/)
      expect(lines.length).toBeGreaterThan(0)
      for (const line of lines) expect(line).toMatch(/;Bernd Mechaniker;.*;Graz$/)
    }
  })

  it('WHEN all sites are chosen THEN everyone is listed and exported with their own site', () => {
    renderSection(vi.fn(), '/hr/clock?view=month&month=2026-08&site=all')

    expect(person('Anna Leiter')?.closest('tr')).toHaveTextContent('Wien')
    expect(person('Bernd Mechaniker')?.closest('tr')).toHaveTextContent('Graz')
    const totals = exportFiles()[1]
    expect(totals[1]).toMatch(/;Anna Leiter;.*;Wien$/)
    expect(totals[2]).toMatch(/;Bernd Mechaniker;.*;Graz$/)
  })

  it('WHEN the company has one site THEN there is no filter and nobody is hidden', () => {
    api.homeSites.mockReturnValue({ data: { sites: [sites[0]], employees }, isLoading: false })
    renderSection()

    expect(screen.queryByRole('combobox', { name: 'Standort' })).not.toBeInTheDocument()
    expect(person('Anna Leiter')).toBeInTheDocument()
    expect(person('Bernd Mechaniker')).toBeInTheDocument()
  })

  it('WHEN the sites are missing THEN the CSV export waits', () => {
    api.homeSites.mockReturnValue({ data: undefined, isLoading: false })
    renderSection()

    expect(exportButton()).toBeDisabled()
    expect(screen.getByRole('button', { name: deHr.clock.month.exportTotals })).toBeDisabled()
  })
})
