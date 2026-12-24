import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import { MonthAttendanceSection } from './MonthAttendanceSection'

const apiMocks = vi.hoisted(() => ({ totals: vi.fn() }))

vi.mock('@/api/hr', () => ({
  useHrAttendance: () => ({ data: [], isLoading: false, error: null }),
  useHrAttendanceDayTotals: apiMocks.totals,
}))
vi.mock('@/api/hr-attendance-rules', () => ({ useAttendanceHints: () => ({ data: undefined, error: null }) }))
vi.mock('@/api/employees', () => ({ useEmployees: () => ({ data: undefined }) }))

const employees = new Map([['anna', 'Anna Leiter']])

function renderWithShift(running: boolean) {
  const shift = { startAt: '2026-08-03T06:00:00Z', endAt: running ? null : '2026-08-03T07:00:00Z', workMinutes: 60, pauseMinutes: 0, doctorMinutes: 0, running }
  apiMocks.totals.mockReturnValue({
    data: [{ employeeId: 'anna', day: '2026-08-03', workMinutes: 60, pauseMinutes: 0, doctorMinutes: 0, breakMissing: false, incomplete: false, shifts: [shift] }],
    isLoading: false,
    error: null,
  })
  render(
    <MemoryRouter initialEntries={['/hr/clock?view=month&month=2026-08']}>
      <MonthAttendanceSection today='2026-08-03' timezone='Europe/Vienna' employeeNames={employees} onOpenDay={vi.fn()} />
    </MemoryRouter>,
  )
}

describe('MonthAttendanceSection (AUT-3016)', () => {
  beforeEach(() => apiMocks.totals.mockReset())

  it('WHEN a shift still runs THEN the table marks the employee and leaves the day out of the total', () => {
    renderWithShift(true)
    expect(screen.getAllByText(deHr.clock.month.csv.running).length).toBeGreaterThan(0)
    expect(screen.queryByText('1:00')).not.toBeInTheDocument()
  })

  it('WHEN no shift runs THEN the table has no running mark and counts the day', () => {
    renderWithShift(false)
    expect(screen.queryByText(deHr.clock.month.csv.running)).not.toBeInTheDocument()
    expect(screen.getAllByText('1:00').length).toBeGreaterThan(0)
  })
})
