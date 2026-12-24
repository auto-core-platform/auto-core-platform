import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { MyAttendanceSection } from './MyAttendanceSection'

registerGermanUiForTests()

const apiMocks = vi.hoisted(() => ({ useHrMyAttendance: vi.fn(), useHrMyAttendanceDayTotals: vi.fn() }))
vi.mock('@/api/hr', () => apiMocks)

const result = (data: unknown, error: unknown = null) => ({ data, error, isLoading: false })
const event = (id: string, type: string, occurredAt: string) => ({ id, employeeId: 'me', type, source: 'SELF', occurredAt, voided: false, needsReview: false })
const shift = (startAt: string, endAt: string | null, running = false) => ({ startAt, endAt, workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, running })
const total = (day: string, workMinutes: number, pauseMinutes = 0, incomplete = false, shifts: ReturnType<typeof shift>[] = []) => ({ employeeId: 'me', day, workMinutes, pauseMinutes, doctorMinutes: 0, incomplete, shifts })

function renderSection() {
  return render(
    <MemoryRouter>
      <MyAttendanceSection today='2026-03-12' timezone='Europe/Vienna' />
    </MemoryRouter>,
  )
}

describe('MyAttendanceSection (AUT-3021)', () => {
  beforeEach(() => {
    apiMocks.useHrMyAttendance.mockReturnValue(
      result([
        event('1', 'CLOCK_IN', '2026-03-10T06:05:00Z'),
        event('2', 'CLOCK_OUT', '2026-03-10T14:35:00Z'),
        event('3', 'CLOCK_IN', '2026-03-11T06:00:00Z'),
      ]),
    )
    apiMocks.useHrMyAttendanceDayTotals.mockReturnValue(result([
        total('2026-03-10', 480, 30, false, [shift('2026-03-10T06:05:00Z', '2026-03-10T14:35:00Z')]),
        total('2026-03-11', 0, 0, true, [shift('2026-03-11T06:00:00Z', null)]),
      ]))
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('lists the own days newest first with times, the month total and no edit controls', () => {
    renderSection()

    expect(apiMocks.useHrMyAttendance).toHaveBeenCalledWith('2026-03-01', '2026-03-31')
    const days = screen.getAllByRole('listitem')
    expect(days.map((day) => day.getAttribute('data-testid'))).toEqual(['my-day-2026-03-11', 'my-day-2026-03-10'])
    expect(days[1].textContent).toContain('10.03.2026')
    expect(days[1].textContent).toContain('07:05 – 15:35')
    expect(days[1].textContent).toContain('8:00 h')
    expect(days[1].textContent).toContain(`${deHr.clock.summary.pause} 0:30 h`)
    expect(within(days[0]).getByText(deHr.clock.month.csv.incomplete)).toBeTruthy()
    expect(screen.getByTestId('my-month-work').textContent).toContain('8:00 h')
    expect(screen.getByTestId('my-month-pause').textContent).toContain('0:30 h')
    expect(within(screen.getByRole('list')).queryByRole('button')).toBeNull()
  })

  it('marks a running day, lists every shift and leaves the day out of the month total', () => {
    apiMocks.useHrMyAttendanceDayTotals.mockReturnValue(
      result([
        total('2026-03-10', 480, 30, false, [shift('2026-03-10T06:05:00Z', '2026-03-10T14:35:00Z')]),
        total('2026-03-12', 200, 0, false, [shift('2026-03-12T05:00:00Z', '2026-03-12T07:00:00Z'), shift('2026-03-12T08:00:00Z', null, true)]),
      ]),
    )
    renderSection()

    const today = screen.getByTestId('my-day-2026-03-12')
    expect(today.textContent).toContain('06:00 – 08:00, 09:00 – —')
    expect(within(today).getByText(deHr.clock.month.csv.running)).toBeTruthy()
    expect(screen.getByTestId('my-month-work').textContent).toContain('8:00 h')
  })

  it('loads the previous month on request', () => {
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: 'Einen Monat zurück' }))

    expect(apiMocks.useHrMyAttendance).toHaveBeenLastCalledWith('2026-02-01', '2026-02-28')
    expect(apiMocks.useHrMyAttendanceDayTotals).toHaveBeenLastCalledWith('2026-02-01', '2026-02-28', { live: false })
  })

  it('shows the empty state and zero totals for a month without times', () => {
    apiMocks.useHrMyAttendance.mockReturnValue(result([]))
    apiMocks.useHrMyAttendanceDayTotals.mockReturnValue(result([]))
    renderSection()

    expect(screen.getByText(deHr.clock.myTimes.empty)).toBeTruthy()
    expect(screen.getByTestId('my-month-work').textContent).toContain('0:00 h')
  })

  it('shows an error instead of totals when loading fails', () => {
    apiMocks.useHrMyAttendanceDayTotals.mockReturnValue(result(undefined, new Error('boom')))
    renderSection()

    expect(screen.getByRole('alert').textContent).toContain(deHr.clock.attendanceUnavailable)
    expect(screen.queryByTestId('my-month-work')).toBeNull()
  })
})
