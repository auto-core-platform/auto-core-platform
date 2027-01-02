import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole, accessWith } from '@/access/test-access'

import deEnums from '../../../../../locales/de/enums.json'
import deHr from '../../../../../locales/de/hr.json'
import { getErrorMessage } from '@/lib/error-utils'
import { registerGermanUiForTests } from '@/test/german-ui'
import HrClockPage from './HrClockPage'

registerGermanUiForTests()

const punch = deHr.punchBar
const eventIn = deEnums.attendanceEventType.CLOCK_IN
const eventPause = deEnums.attendanceEventType.PAUSE
const eventOut = deEnums.attendanceEventType.CLOCK_OUT

const apiMocks = vi.hoisted(() => ({
  useAccess: vi.fn(),
  useHrMe: vi.fn(),
  useHrMeClock: vi.fn(),
  usePunchClock: vi.fn(),
  usePunchEmployeeClock: vi.fn(),
  useHrAttendance: vi.fn(),
  useHrAttendanceHomeSites: vi.fn(),
  useHrAttendanceDayTotals: vi.fn(),
  useHrAttendanceCalendar: vi.fn(),
  useHrAttendanceSummary: vi.fn(),
  useHrAttendanceReportContext: vi.fn(),
  useAttendanceHints: vi.fn(),
  useHrMyAttendance: vi.fn(),
  useHrMyAttendanceDayTotals: vi.fn(),
  useTeamLeave: vi.fn(),
  useHrEmployeeClock: vi.fn(),
  useEmployees: vi.fn(),
  downloadCsv: vi.fn(),
  activeRole: { current: undefined as string | undefined },
}))

vi.mock('@/api/hr-attendance-requests', () => ({
  useMyAttendanceRequests: () => ({ data: [] }),
  usePendingAttendanceRequests: () => ({ data: [] }),
  useMyAttendanceEntries: () => ({ data: [] }),
  useCreateAttendanceRequest: () => ({ mutate: vi.fn(), isPending: false }),
  useDecideAttendanceRequest: () => ({ mutateAsync: vi.fn() }),
}))

vi.mock('@/access/use-access', () => ({ useAccess: apiMocks.useAccess }))

vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: apiMocks.activeRole.current === undefined ? undefined : { activeRole: apiMocks.activeRole.current } }),
}))
vi.mock('@/api/hr', () => ({
  useHrAttendanceHomeSites: apiMocks.useHrAttendanceHomeSites,
  useHrMe: apiMocks.useHrMe,
  useHrMeClock: apiMocks.useHrMeClock,
  usePunchClock: apiMocks.usePunchClock,
  usePunchEmployeeClock: apiMocks.usePunchEmployeeClock,
  useCreateAttendanceBreak: () => ({ mutate: vi.fn(), isPending: false }),
  useHrAttendance: apiMocks.useHrAttendance,
  useHrAttendanceDayTotals: apiMocks.useHrAttendanceDayTotals,
  useHrAttendanceCalendar: apiMocks.useHrAttendanceCalendar,
  useHrAttendanceSummary: apiMocks.useHrAttendanceSummary,
  useHrAttendanceReportContext: apiMocks.useHrAttendanceReportContext,
  useHrMyAttendance: apiMocks.useHrMyAttendance,
  useHrMyAttendanceDayTotals: apiMocks.useHrMyAttendanceDayTotals,
  useTeamLeave: apiMocks.useTeamLeave,
  useHrEmployeeClock: apiMocks.useHrEmployeeClock,
  useConfirmAttendanceReview: () => ({ mutate: vi.fn(), isPending: false }),
}))

// Working time hints and limits have their own tests (components/hr/AttendanceHints.test.tsx).
vi.mock('@/api/hr-attendance-rules', () => ({
  useAttendanceHints: apiMocks.useAttendanceHints,
  useAttendanceRules: () => ({ data: undefined, error: null }),
  useUpdateAttendanceRules: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

vi.mock('@/api/employees', () => ({
  useEmployees: apiMocks.useEmployees,
}))

vi.mock('@/lib/csv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/csv')>()),
  downloadCsv: apiMocks.downloadCsv,
}))

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}))

vi.mock('@/components/data-table/DataTable', () => ({
  DataTable: ({ searchPlaceholder, data, csvFileName, enableCsvExport }: { searchPlaceholder?: string; csvFileName?: string; enableCsvExport?: boolean; data?: Array<{ time?: string; employee?: string; day?: string; name?: string; site?: string }> }) => (
    <div data-testid='attendance-table' data-csv-file-name={csvFileName} data-csv-export={enableCsvExport}>
      <input placeholder={searchPlaceholder} />
      {data?.map((row, index) => <span key={index} data-employee={row.employee} data-day={row.day} data-site={row.site}>{row.time}{row.name}</span>)}
      <span>Attendance rows</span>
    </div>
  ),
}))

// Matches apps/core-api/test/tenant-test-utils.ts
const HR_TEST_ANNUAL_LEAVE_MINUTES = 12875

const linkedEmployee = {
  id: 'employee-1',
  name: 'Ada Lovelace',
  role: 'SERVICE_ADVISOR' as const,
  isActive: true,
  hiredOn: '2026-01-01',
  annualLeaveMinutes: HR_TEST_ANNUAL_LEAVE_MINUTES,
}

const secondEmployee = {
  id: 'employee-2',
  name: 'Grace Hopper',
  role: 'MECHANIC' as const,
  isActive: true,
  sortOrder: 2,
  userId: null,
  motherLanguageCode: null,
  hiredOn: null,
  annualLeaveMinutes: HR_TEST_ANNUAL_LEAVE_MINUTES,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: HR_TEST_ANNUAL_LEAVE_MINUTES,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const inactiveEmployee = {
  ...secondEmployee,
  id: 'employee-inactive',
  name: 'Inactive Employee',
  isActive: false,
  sortOrder: 1,
}

const todayEvents = [
  {
    id: 'event-1',
    employeeId: linkedEmployee.id,
    type: 'CLOCK_IN' as const,
    source: 'SELF' as const,
    occurredAt: '2026-08-23T08:05:00+02:00',
    createdAt: '2026-08-23T08:05:00+02:00',
  },
  {
    id: 'event-2',
    employeeId: linkedEmployee.id,
    type: 'PAUSE' as const,
    source: 'SELF' as const,
    occurredAt: '2026-08-23T12:10:00+02:00',
    createdAt: '2026-08-23T12:10:00+02:00',
  },
  {
    id: 'event-3',
    employeeId: linkedEmployee.id,
    type: 'CLOCK_OUT' as const,
    source: 'SELF' as const,
    occurredAt: '2026-08-23T17:35:00+02:00',
    createdAt: '2026-08-23T17:35:00+02:00',
  },
]

function createQueryResult<T>(data: T, overrides: Record<string, unknown> = {}) {
  return {
    data,
    error: null,
    isLoading: false,
    ...overrides,
  }
}

function setupMocks(role: 'OWNER' | 'ADMIN' | 'SALES' | 'ACCOUNTING' = 'SALES') {
  const punchClock = vi.fn()
  const punchEmployeeClock = vi.fn()

  apiMocks.useAccess.mockReturnValue(accessForRole(role))
  apiMocks.activeRole.current = role
  apiMocks.useHrMe.mockReturnValue(
    createQueryResult({
      employee: linkedEmployee,
      clockState: 'CLOCKED_IN',
      remainingLeaveMinutes: HR_TEST_ANNUAL_LEAVE_MINUTES,
      timezone: 'Europe/Vienna',
    }),
  )
  apiMocks.useHrMeClock.mockReturnValue(
    createQueryResult({ state: 'CLOCKED_IN', lastEvent: todayEvents[0], todayEvents }),
  )
  apiMocks.usePunchClock.mockReturnValue({ mutate: punchClock, isPending: false })
  apiMocks.usePunchEmployeeClock.mockReturnValue({ mutate: punchEmployeeClock, isPending: false })
  apiMocks.useHrAttendance.mockReturnValue(createQueryResult(todayEvents))
  apiMocks.useHrAttendanceHomeSites.mockReturnValue(createQueryResult({ sites: [], employees: [] }))
  apiMocks.useHrAttendanceSummary.mockReturnValue(createQueryResult(undefined))
  apiMocks.useAttendanceHints.mockReturnValue(createQueryResult([]))
  apiMocks.useTeamLeave.mockReturnValue(createQueryResult([]))
  apiMocks.useHrMyAttendance.mockReturnValue(createQueryResult([]))
  apiMocks.useHrMyAttendanceDayTotals.mockReturnValue(createQueryResult([]))
  apiMocks.useHrAttendanceDayTotals.mockReturnValue(createQueryResult([]))
  apiMocks.useHrAttendanceCalendar.mockReturnValue(createQueryResult([]))
  apiMocks.useHrEmployeeClock.mockReturnValue(
    createQueryResult({ state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [] }),
  )
  apiMocks.useEmployees.mockReturnValue(
    createQueryResult({ data: [linkedEmployee, secondEmployee], meta: { total: 2 } }),
  )

  return { punchClock, punchEmployeeClock }
}

function LocationProbe() {
  const { search } = useLocation()
  return <output data-testid='location-search'>{search}</output>
}

function renderPage(url = '/hr/clock') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <HrClockPage />
      <LocationProbe />
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('HrClockPage', () => {
  beforeEach(() => {
    setupMocks()
  })

  it('shows a member without attendance rights their own past days (AUT-3021)', () => {
    renderPage()

    expect(screen.getByRole('heading', { name: deHr.clock.myTimes.days })).toBeTruthy()
    expect(screen.getByTestId('my-month-work').textContent).toBe(`${deHr.clock.summary.work}0:00 h`)
    expect(screen.getByText(deHr.clock.myTimes.empty)).toBeTruthy()
  })

  it.each(['OWNER', 'ADMIN'] as const)('adds no own-days section for %s, who has the team month view', (role) => {
    setupMocks(role)
    renderPage()

    expect(screen.queryByRole('heading', { name: deHr.clock.myTimes.days })).toBeNull()
    expect(apiMocks.useHrMyAttendance).not.toHaveBeenCalled()
  })

  it('renders the linked employee state, four punch buttons, the correction request, and tenant-local timeline', () => {
    renderPage()

    expect(screen.getByRole('heading', { name: deHr.clock.pageTitle })).toBeInTheDocument()
    expect(screen.getByText('Eingestempelt')).toBeInTheDocument()
    expect(within(screen.getByTestId('hr-clock-header')).getAllByRole('button')).toHaveLength(4)
    expect(screen.getByRole('button', { name: deHr.clock.request.open })).toBeInTheDocument()

    expect(screen.getByRole('button', { name: punch.clockIn })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: punch.pause })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: punch.doctor })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: punch.clockOut })).toBeInTheDocument()
    expect(screen.getByText('08:05')).toBeInTheDocument()
    expect(screen.getByText('12:10')).toBeInTheDocument()
    expect(screen.getByText('17:35')).toBeInTheDocument()
    const timelineRows = screen.getAllByRole('listitem')
    expect(within(timelineRows[0]).getByText(eventIn)).toBeInTheDocument()
    expect(within(timelineRows[1]).getByText(eventPause)).toBeInTheDocument()
    expect(within(timelineRows[2]).getByText(eventOut)).toBeInTheDocument()
  })

  it('formats UTC events and the attendance range in the tenant timezone', () => {
    setupMocks('ADMIN')
    const utcEvent = {
      ...todayEvents[0],
      occurredAt: '2026-08-24T06:05:00.000Z',
      createdAt: '2026-08-24T06:05:00.000Z',
    }
    apiMocks.useHrMeClock.mockReturnValue(
      createQueryResult({ state: 'CLOCKED_IN', lastEvent: utcEvent, todayEvents: [utcEvent] }),
    )
    apiMocks.useHrAttendance.mockReturnValue(createQueryResult([utcEvent]))

    renderPage()

    expect(screen.getAllByText('08:05')).toHaveLength(2)
    expect(screen.queryByText(deHr.clock.todayTimeline)).not.toBeInTheDocument()
    expect(screen.getByLabelText(deHr.clock.attendanceDay)).toHaveValue('24.08.2026')
    expect(apiMocks.useHrAttendance).toHaveBeenCalledWith(
      '2026-08-24',
      '2026-08-24',
    )
  })

  it('WHEN an event is stored in UTC THEN the row and the CSV file name carry the tenant-local day', () => {
    setupMocks('ADMIN')
    const utcEvent = { ...todayEvents[0], occurredAt: '2026-08-23T06:05:00.000Z', createdAt: '2026-08-23T06:05:00.000Z' }
    apiMocks.useHrAttendance.mockReturnValue(createQueryResult([utcEvent]))

    renderPage()

    const table = screen.getByTestId('attendance-table')
    expect(screen.getByLabelText(deHr.clock.attendanceDay)).toHaveValue('23.08.2026')
    expect(table).toHaveAttribute('data-csv-file-name', 'anwesenheit_ada-lovelace_2026-08-23.csv')
    const attendanceRow = within(table).getByText('08:05')
    expect(attendanceRow).toHaveAttribute('data-employee', 'Ada Lovelace')
    expect(attendanceRow).toHaveAttribute('data-day', '2026-08-23')
  })

  it('WHEN the home sites are loaded THEN the day export carries the home site of each row (AUT-3027)', () => {
    setupMocks('ADMIN')
    apiMocks.useHrAttendanceHomeSites.mockReturnValue(
      createQueryResult({
        sites: [{ id: 'grz', name: 'Graz' }],
        employees: [{ employeeId: linkedEmployee.id, siteId: 'grz', siteName: 'Graz' }],
      }),
    )

    renderPage()

    const table = screen.getByTestId('attendance-table')
    expect(table).toHaveAttribute('data-csv-export', 'true')
    expect(within(table).getByText('08:05')).toHaveAttribute('data-site', 'Graz')
  })

  it.each([
    ['are loading', { isLoading: true }],
    ['have failed', { error: new Error('down') }],
  ])('WHEN the home sites %s THEN the day export waits and the entries stay (AUT-3027)', (_, state) => {
    setupMocks('ADMIN')
    apiMocks.useHrAttendanceHomeSites.mockReturnValue(createQueryResult(undefined, state))

    renderPage()

    const table = screen.getByTestId('attendance-table')
    expect(table).toHaveAttribute('data-csv-export', 'false')
    expect(within(table).getByText('08:05')).toBeInTheDocument()
  })

  it('shows manager actions in the page header and the attendance table below', () => {
    setupMocks('OWNER')
    renderPage()

    const pageHeader = screen.getByTestId('hr-clock-header')
    expect(within(pageHeader).getByLabelText(deHr.clock.employee)).toBeInTheDocument()
    expect(within(pageHeader).getByRole('button', { name: punch.clockIn })).toBeInTheDocument()
    expect(screen.getByLabelText(deHr.clock.attendanceDay)).toHaveValue('23.08.2026')
    expect(screen.getByPlaceholderText(deHr.clock.searchPlaceholder)).toBeInTheDocument()
    expect(screen.getByText(deHr.clock.teamAttendance)).toBeInTheDocument()

    cleanup()
    setupMocks('SALES')
    renderPage()

    expect(screen.queryByLabelText(deHr.clock.employee)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(deHr.clock.attendanceDay)).not.toBeInTheDocument()
    expect(screen.queryByPlaceholderText(deHr.clock.searchPlaceholder)).not.toBeInTheDocument()
  })

  // Regression: the empty timeline was a bare muted paragraph, not the shared Empty.
  it('WHEN there are no clock events today THEN the shared Empty is shown with the German text', () => {
    apiMocks.useHrMeClock.mockReturnValue(
      createQueryResult({ state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [] }),
    )

    const { container } = renderPage()

    expect(container.querySelector('[data-slot="empty"]')).toHaveTextContent(deHr.clock.noEventsToday)
  })

  it('uses the selected employee current clock state instead of historical attendance events', () => {
    setupMocks('ADMIN')
    apiMocks.useHrEmployeeClock.mockReturnValue(
      createQueryResult({ state: 'CLOCKED_IN', lastEvent: todayEvents[0], todayEvents: [] }),
    )

    renderPage()
    fireEvent.change(screen.getByLabelText(deHr.clock.employee), { target: { value: secondEmployee.id } })

    expect(screen.getByRole('button', { name: punch.clockIn })).toBeDisabled()
    expect(screen.getByRole('button', { name: punch.pause })).not.toBeDisabled()
  })

  it('disables selected employee punch actions while current clock state is loading', () => {
    setupMocks('ADMIN')
    apiMocks.useHrEmployeeClock.mockReturnValue(
      createQueryResult(undefined, { isLoading: true }),
    )

    renderPage()
    fireEvent.change(screen.getByLabelText(deHr.clock.employee), { target: { value: secondEmployee.id } })

    expect(screen.getByRole('button', { name: punch.clockIn })).toBeDisabled()
    expect(screen.getByRole('button', { name: punch.pause })).toBeDisabled()
    expect(screen.getByRole('button', { name: punch.doctor })).toBeDisabled()
    expect(screen.getByRole('button', { name: punch.clockOut })).toBeDisabled()
  })

  it('disables selected employee punch actions when current clock state returns 403', () => {
    setupMocks('ADMIN')
    const forbiddenError = Object.assign(new Error('Attendance unavailable'), { status: 403 })
    apiMocks.useHrEmployeeClock.mockReturnValue(
      createQueryResult(undefined, { error: forbiddenError }),
    )

    renderPage()
    fireEvent.change(screen.getByLabelText(deHr.clock.employee), { target: { value: secondEmployee.id } })

    expect(screen.getByRole('button', { name: punch.clockIn })).toBeDisabled()
    expect(screen.getByRole('button', { name: punch.pause })).toBeDisabled()
    expect(screen.getByRole('button', { name: punch.doctor })).toBeDisabled()
    expect(screen.getByRole('button', { name: punch.clockOut })).toBeDisabled()
  })

  it('renders the documented state when the employee link is missing', () => {
    const forbiddenError = Object.assign(new Error('No employee record linked to this account'), {
      status: 403,
    })
    apiMocks.useHrMe.mockReturnValue(createQueryResult(undefined, { error: forbiddenError }))
    apiMocks.useHrMeClock.mockReturnValue(createQueryResult(undefined, { error: forbiddenError }))

    renderPage()

    expect(screen.getByText(deHr.clock.missingEmployee.title)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: deHr.clock.missingEmployee.link })).toHaveAttribute(
      'href',
      '/hr/employees',
    )
  })

  it.each(['OWNER', 'ADMIN'] as const)('keeps %s controls usable when the manager has no linked employee', (role) => {
    setupMocks(role)
    const forbiddenError = Object.assign(new Error('No employee record linked to this account'), {
      status: 403,
    })
    apiMocks.useHrMe.mockReturnValue(createQueryResult(undefined, { error: forbiddenError }))
    apiMocks.useHrMeClock.mockReturnValue(createQueryResult(undefined, { error: forbiddenError }))
    apiMocks.useEmployees.mockReturnValue(
      createQueryResult({ data: [inactiveEmployee, secondEmployee], meta: { total: 2 } }),
    )
    apiMocks.useHrEmployeeClock.mockReturnValue(
      createQueryResult({ state: 'CLOCKED_IN', lastEvent: todayEvents[0], todayEvents: [] }),
    )

    renderPage()

    expect(screen.queryByText(deHr.clock.missingEmployee.title)).not.toBeInTheDocument()
    expect(screen.getByLabelText(deHr.clock.employee)).toHaveValue(secondEmployee.id)
    expect(screen.getByText(deHr.clock.teamAttendance)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: punch.pause })).not.toBeDisabled()
    expect(screen.getByRole('button', { name: punch.clockIn })).toBeDisabled()
    expect(apiMocks.useHrEmployeeClock).toHaveBeenLastCalledWith(secondEmployee.id)
  })

  it('uses the selected clock response timezone for an unlinked manager', () => {
    setupMocks('ADMIN')
    const forbiddenError = Object.assign(new Error('No employee record linked to this account'), {
      status: 403,
    })
    const selectedEmployeeEvent = {
      ...todayEvents[0],
      employeeId: secondEmployee.id,
      occurredAt: '2026-08-24T06:05:00.000Z',
      createdAt: '2026-08-24T06:05:00.000Z',
    }

    apiMocks.useHrMe.mockReturnValue(createQueryResult(undefined, { error: forbiddenError }))
    apiMocks.useHrMeClock.mockReturnValue(createQueryResult(undefined, { error: forbiddenError }))
    apiMocks.useEmployees.mockReturnValue(
      createQueryResult({ data: [secondEmployee], meta: { total: 1 } }),
    )
    apiMocks.useHrEmployeeClock.mockReturnValue(
      createQueryResult({
        state: 'CLOCKED_IN',
        lastEvent: selectedEmployeeEvent,
        todayEvents: [],
        timezone: 'America/Los_Angeles',
      }),
    )
    apiMocks.useHrAttendance.mockReturnValue(createQueryResult([selectedEmployeeEvent]))

    renderPage()

    expect(within(screen.getByTestId('attendance-table')).getByText('23:05')).toBeInTheDocument()
  })

  it('uses the self clock mutation with only the event type', () => {
    const { punchClock } = setupMocks('SALES')
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: punch.doctor }))

    expect(punchClock).toHaveBeenCalledWith({ type: 'DOCTOR' }, expect.any(Object))
    expect(punchClock.mock.calls[0][0]).toEqual({ type: 'DOCTOR' })
  })

  it('uses the employee clock mutation with employeeId and type for a selected employee', () => {
    const { punchEmployeeClock } = setupMocks('ADMIN')
    renderPage()

    fireEvent.change(screen.getByLabelText(deHr.clock.employee), { target: { value: secondEmployee.id } })
    fireEvent.click(screen.getByRole('button', { name: punch.clockIn }))

    expect(punchEmployeeClock).toHaveBeenCalledWith(
      { employeeId: secondEmployee.id, type: 'CLOCK_IN' },
      expect.any(Object),
    )
    expect(punchEmployeeClock.mock.calls[0][0]).toEqual({
      employeeId: secondEmployee.id,
      type: 'CLOCK_IN',
    })
  })
})

describe('HrClockPage without the employee list and punch rights (AUT-3019)', () => {
  it('does not request the employee list for ACCOUNTING', () => {
    setupMocks('ACCOUNTING')
    renderPage()

    expect(apiMocks.useEmployees).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }))
  })

  it('disables the punch buttons for ACCOUNTING and says why', () => {
    setupMocks('ACCOUNTING')
    apiMocks.useHrMeClock.mockReturnValue(createQueryResult({ state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [] }))
    renderPage()

    for (const name of [punch.clockIn, punch.pause, punch.doctor, punch.clockOut]) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }
    expect(screen.getByRole('button', { name: punch.clockIn })).toHaveAccessibleDescription(punch.noPunchPermission)
  })

  it('keeps punching enabled without a reason line for a role that may punch', () => {
    setupMocks('SALES')
    apiMocks.useHrMeClock.mockReturnValue(createQueryResult({ state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [] }))
    renderPage()

    expect(screen.getByRole('button', { name: punch.clockIn })).toBeEnabled()
    expect(screen.queryByText(punch.noPunchPermission)).not.toBeInTheDocument()
  })

  it('offers no link to the employees without the right when no employee record is linked', () => {
    setupMocks('ACCOUNTING')
    apiMocks.useHrMe.mockReturnValue({ data: undefined, error: { status: 403 }, isLoading: false })
    renderPage()

    expect(screen.getByText(deHr.clock.missingEmployee.title)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: deHr.clock.missingEmployee.link })).not.toBeInTheDocument()
  })
})

describe('HrClockPage page states and side effects', () => {
  const noLinkError = Object.assign(new Error('No employee record linked to this account'), { status: 403 })
  const serverError = Object.assign(new Error('Server exploded'), { status: 500 })

  beforeEach(() => {
    setupMocks()
  })

  it('shows the skeleton instead of content while a non-manager loads the profile or clock', () => {
    apiMocks.useHrMe.mockReturnValue(createQueryResult(undefined, { isLoading: true }))
    apiMocks.useHrMeClock.mockReturnValue(createQueryResult(undefined, { isLoading: true }))

    renderPage()

    expect(screen.getByTestId('hr-clock-skeleton')).toBeInTheDocument()
    expect(screen.queryByText(deHr.clock.todayTimeline)).not.toBeInTheDocument()
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })

  it('shows the skeleton when only the clock is still loading', () => {
    apiMocks.useHrMeClock.mockReturnValue(createQueryResult(undefined, { isLoading: true }))

    renderPage()

    expect(screen.getByTestId('hr-clock-skeleton')).toBeInTheDocument()
  })

  it('shows the error alert and a toast when the profile fails with a non-403 error', () => {
    apiMocks.useHrMe.mockReturnValue(createQueryResult(undefined, { error: serverError }))

    renderPage()

    expect(screen.getByText(deHr.clock.attendanceUnavailable)).toBeInTheDocument()
    expect(
      screen.getByText(getErrorMessage(serverError, deHr.clock.toast.loadTimeClockFailed)),
    ).toBeInTheDocument()
    expect(screen.queryByText(deHr.clock.todayTimeline)).not.toBeInTheDocument()
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith(
      getErrorMessage(serverError, deHr.clock.toast.loadProfileFailed),
    )
  })

  it('toasts a clock load failure with the clock fallback', () => {
    apiMocks.useHrMeClock.mockReturnValue(createQueryResult(undefined, { error: serverError }))

    renderPage()

    expect(screen.getByText(deHr.clock.attendanceUnavailable)).toBeInTheDocument()
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith(
      getErrorMessage(serverError, deHr.clock.toast.loadClockFailed),
    )
  })

  it('shows the generic fallback message when a non-manager has no data and no error', () => {
    apiMocks.useHrMe.mockReturnValue(createQueryResult(undefined))
    apiMocks.useHrMeClock.mockReturnValue(createQueryResult(undefined))

    renderPage()

    expect(screen.getByText(deHr.clock.attendanceUnavailable)).toBeInTheDocument()
    expect(screen.getByText(deHr.clock.toast.loadTimeClockFailed)).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('does not toast and hides the punch bar for the missing-employee 403', () => {
    apiMocks.useHrMe.mockReturnValue(createQueryResult(undefined, { error: noLinkError }))
    apiMocks.useHrMeClock.mockReturnValue(createQueryResult(undefined, { error: noLinkError }))

    renderPage()

    expect(toast.error).not.toHaveBeenCalled()
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(screen.queryByText(deHr.clock.attendanceUnavailable)).not.toBeInTheDocument()
  })

  it('does not show the missing-employee state to a manager and still toasts non-403 failures', () => {
    setupMocks('OWNER')
    apiMocks.useHrMe.mockReturnValue(createQueryResult(undefined, { error: serverError }))

    renderPage()

    expect(screen.queryByText(deHr.clock.attendanceUnavailable)).not.toBeInTheDocument()
    expect(screen.getByText(deHr.clock.teamAttendance)).toBeInTheDocument()
    expect(toast.error).toHaveBeenCalledWith(
      getErrorMessage(serverError, deHr.clock.toast.loadProfileFailed),
    )
  })

  it('renders an empty timeline hint when there are no events today', () => {
    apiMocks.useHrMeClock.mockReturnValue(
      createQueryResult({ state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [] }),
    )

    renderPage()

    expect(screen.getByText(deHr.clock.todayTimeline)).toBeInTheDocument()
    expect(screen.getByText(deHr.clock.todayTimelineHint)).toBeInTheDocument()
    expect(screen.getByText(deHr.clock.noEventsToday)).toBeInTheDocument()
    expect(screen.queryAllByRole('listitem')).toHaveLength(0)
  })

  it('orders the timeline chronologically regardless of response order', () => {
    apiMocks.useHrMeClock.mockReturnValue(
      createQueryResult({
        state: 'CLOCKED_OUT',
        lastEvent: todayEvents[2],
        todayEvents: [todayEvents[2], todayEvents[0], todayEvents[1]],
      }),
    )

    renderPage()

    const rows = screen.getAllByRole('listitem')
    expect(within(rows[0]).getByText('08:05')).toBeInTheDocument()
    expect(within(rows[1]).getByText('12:10')).toBeInTheDocument()
    expect(within(rows[2]).getByText('17:35')).toBeInTheDocument()
  })

  it('disables every self punch button while the self punch is pending', () => {
    apiMocks.usePunchClock.mockReturnValue({ mutate: vi.fn(), isPending: true })

    renderPage()

    for (const label of [punch.clockIn, punch.pause, punch.doctor, punch.clockOut]) {
      expect(screen.getByRole('button', { name: label })).toBeDisabled()
    }
  })

  it('toasts the self punch failure with the punch fallback', () => {
    const { punchClock } = setupMocks('SALES')
    punchClock.mockImplementation((_payload, options) => options.onError(serverError))
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: punch.pause }))

    expect(toast.error).toHaveBeenCalledWith(getErrorMessage(serverError, deHr.clock.toast.punchFailed))
  })

  it.each(['self', 'employee'] as const)(
    'toasts the translated later-event conflict for a %s punch',
    (kind) => {
      const conflict = Object.assign(new Error('conflict'), {
        status: 409,
        data: { code: 'HR_ATTENDANCE_LATER_EVENT_EXISTS' },
      })
      const mocks = setupMocks(kind === 'self' ? 'SALES' : 'ADMIN')
      const mutate = kind === 'self' ? mocks.punchClock : mocks.punchEmployeeClock
      mutate.mockImplementation((_payload, options) => options.onError(conflict))
      renderPage()
      if (kind === 'employee') {
        fireEvent.change(screen.getByLabelText(deHr.clock.employee), {
          target: { value: secondEmployee.id },
        })
      }

      fireEvent.click(
        screen.getByRole('button', {
          name: kind === 'self' ? punch.pause : punch.clockIn,
        }),
      )

      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('spätere Stempelung'),
      )
    },
  )

  it.each(['self', 'employee'] as const)(
    'toasts person and current state for a stale %s punch (AUT-1380)',
    (kind) => {
      const conflict = Object.assign(new Error('conflict'), {
        status: 409,
        data: {
          code: 'HR_ATTENDANCE_INVALID_TRANSITION',
          employeeName: 'Sabine Kern',
          currentState: 'CLOCKED_IN',
          since: '2026-12-08T06:12:00.000Z',
        },
      })
      const mocks = setupMocks(kind === 'self' ? 'SALES' : 'ADMIN')
      const mutate = kind === 'self' ? mocks.punchClock : mocks.punchEmployeeClock
      mutate.mockImplementation((_payload, options) => options.onError(conflict))
      renderPage()
      if (kind === 'employee') {
        fireEvent.change(screen.getByLabelText(deHr.clock.employee), {
          target: { value: secondEmployee.id },
        })
      }

      fireEvent.click(
        screen.getByRole('button', { name: kind === 'self' ? punch.pause : punch.clockIn }),
      )

      expect(toast.error).toHaveBeenCalledWith(
        expect.stringMatching(/^Sabine Kern: bereits Eingestempelt \(seit \d{2}:\d{2}\)$/),
      )
    },
  )

  it('confirms a self punch with the time (AUT-1381)', () => {
    const { punchClock } = setupMocks('SALES')
    punchClock.mockImplementation((_payload, options) =>
      options.onSuccess({ state: 'PAUSED', event: { type: 'PAUSE', occurredAt: '2026-12-08T11:01:00.000Z' } }),
    )
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: punch.pause }))

    expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/^Pause ab \d{2}:\d{2}$/))
  })

  it('confirms a punch for another employee with their name (AUT-1381)', () => {
    const { punchEmployeeClock } = setupMocks('ADMIN')
    punchEmployeeClock.mockImplementation((_payload, options) =>
      options.onSuccess({ state: 'CLOCKED_IN', event: { type: 'CLOCK_IN', occurredAt: '2026-12-08T11:01:00.000Z' } }),
    )
    renderPage()

    fireEvent.change(screen.getByLabelText(deHr.clock.employee), { target: { value: secondEmployee.id } })
    fireEvent.click(screen.getByRole('button', { name: punch.clockIn }))

    expect(toast.success).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^${secondEmployee.name}: Eingestempelt um \\d{2}:\\d{2}$`)),
    )
  })

  it('toasts the employee punch failure with the employee punch fallback', () => {
    const { punchEmployeeClock } = setupMocks('ADMIN')
    punchEmployeeClock.mockImplementation((_payload, options) => options.onError(serverError))
    renderPage()

    fireEvent.change(screen.getByLabelText(deHr.clock.employee), { target: { value: secondEmployee.id } })
    fireEvent.click(screen.getByRole('button', { name: punch.clockIn }))

    expect(toast.error).toHaveBeenCalledWith(
      getErrorMessage(serverError, deHr.clock.toast.punchEmployeeFailed),
    )
  })

  it('lets a manager punch for themselves through the self mutation', () => {
    const { punchClock, punchEmployeeClock } = setupMocks('ADMIN')
    renderPage()

    expect(screen.getByLabelText(deHr.clock.employee)).toHaveValue(linkedEmployee.id)
    fireEvent.click(screen.getByRole('button', { name: punch.pause }))

    expect(punchClock).toHaveBeenCalledWith({ type: 'PAUSE' }, expect.any(Object))
    expect(punchEmployeeClock).not.toHaveBeenCalled()
  })

  it('uses the self pending flag for the own employee and the employee flag for others', () => {
    setupMocks('ADMIN')
    apiMocks.usePunchClock.mockReturnValue({ mutate: vi.fn(), isPending: true })
    apiMocks.usePunchEmployeeClock.mockReturnValue({ mutate: vi.fn(), isPending: false })
    apiMocks.useHrEmployeeClock.mockReturnValue(
      createQueryResult({ state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [] }),
    )
    renderPage()

    expect(screen.getByRole('button', { name: punch.pause })).toBeDisabled()

    fireEvent.change(screen.getByLabelText(deHr.clock.employee), { target: { value: secondEmployee.id } })
    expect(screen.getByRole('button', { name: punch.clockIn })).not.toBeDisabled()

    apiMocks.usePunchEmployeeClock.mockReturnValue({ mutate: vi.fn(), isPending: true })
    cleanup()
    renderPage()
    fireEvent.change(screen.getByLabelText(deHr.clock.employee), { target: { value: secondEmployee.id } })
    expect(screen.getByRole('button', { name: punch.clockIn })).toBeDisabled()
  })

  it('WHEN a manager selects another employee THEN the heading names them and the own timeline is hidden', () => {
    setupMocks('OWNER')
    renderPage()
    fireEvent.change(screen.getByLabelText(deHr.clock.employee), { target: { value: secondEmployee.id } })

    expect(screen.getByTestId('attendance-employee-heading')).toHaveTextContent(
      deHr.clock.attendanceOf.replace('{{name}}', secondEmployee.name),
    )
    expect(screen.queryByText(deHr.clock.todayTimeline)).not.toBeInTheDocument()
  })

  it('AUT-2998: lists inactive employees last with a suffix and puts the linked employee first when missing from the list', () => {
    setupMocks('OWNER')
    apiMocks.useEmployees.mockReturnValue(
      createQueryResult({ data: [inactiveEmployee, secondEmployee], meta: { total: 2 } }),
    )

    renderPage()

    const options = within(screen.getByLabelText(deHr.clock.employee)).getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual([
      linkedEmployee.name,
      secondEmployee.name,
      `${inactiveEmployee.name} (${deHr.clock.inactiveSuffix})`,
    ])
    expect(screen.getByLabelText(deHr.clock.employee)).toHaveValue(linkedEmployee.id)
  })

  it('does not duplicate the linked employee when already in the list', () => {
    setupMocks('OWNER')

    renderPage()

    const options = within(screen.getByLabelText(deHr.clock.employee)).getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual([linkedEmployee.name, secondEmployee.name])
  })

  it('disables the employee select while employees load', () => {
    setupMocks('OWNER')
    apiMocks.useEmployees.mockReturnValue(createQueryResult(undefined, { isLoading: true }))

    renderPage()

    expect(screen.getByLabelText(deHr.clock.employee)).toBeDisabled()
  })

  it('labels a selected employee without a clock state as unavailable', () => {
    setupMocks('ADMIN')
    apiMocks.useHrEmployeeClock.mockReturnValue(createQueryResult(undefined))

    renderPage()
    fireEvent.change(screen.getByLabelText(deHr.clock.employee), { target: { value: secondEmployee.id } })

    expect(screen.getByText(deHr.clock.unavailable)).toBeInTheDocument()
    expect(apiMocks.useHrEmployeeClock).toHaveBeenLastCalledWith(secondEmployee.id)
  })

  it('does not request a separate clock for the linked employee', () => {
    setupMocks('ADMIN')

    renderPage()

    expect(apiMocks.useHrEmployeeClock).toHaveBeenLastCalledWith(null)
  })

  it('hides the own timeline for a manager without a linked employee but keeps team attendance', () => {
    setupMocks('ADMIN')
    apiMocks.useHrMe.mockReturnValue(createQueryResult(undefined, { error: noLinkError }))
    apiMocks.useHrMeClock.mockReturnValue(createQueryResult(undefined, { error: noLinkError }))
    apiMocks.useEmployees.mockReturnValue(createQueryResult({ data: [secondEmployee], meta: { total: 1 } }))

    renderPage()

    expect(screen.queryByText(deHr.clock.todayTimeline)).not.toBeInTheDocument()
    expect(screen.getByText(deHr.clock.teamAttendance)).toBeInTheDocument()
  })

  it('shows no team attendance when a manager has no selectable employee', () => {
    setupMocks('ADMIN')
    apiMocks.useHrMe.mockReturnValue(createQueryResult(undefined, { error: noLinkError }))
    apiMocks.useHrMeClock.mockReturnValue(createQueryResult(undefined, { error: noLinkError }))
    apiMocks.useEmployees.mockReturnValue(createQueryResult({ data: [], meta: { total: 0 } }))

    renderPage()

    expect(screen.queryByText(deHr.clock.teamAttendance)).not.toBeInTheDocument()
    for (const label of [punch.clockIn, punch.pause, punch.doctor, punch.clockOut]) {
      expect(screen.getByRole('button', { name: label })).toBeDisabled()
    }
  })

  it('derives the attendance day from the first valid event day, skipping invalid timestamps', () => {
    setupMocks('ADMIN')
    const invalidEvent = { ...todayEvents[0], id: 'event-invalid', occurredAt: 'not-a-date' }
    apiMocks.useHrMeClock.mockReturnValue(
      createQueryResult({
        state: 'CLOCKED_IN',
        lastEvent: todayEvents[0],
        todayEvents: [invalidEvent, todayEvents[0]],
      }),
    )

    renderPage()

    expect(screen.getByLabelText(deHr.clock.attendanceDay)).toHaveValue('23.08.2026')
  })

  it('falls back to the current day when there are no events today', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-01T10:00:00+02:00'))
    try {
      setupMocks('ADMIN')
      apiMocks.useHrMeClock.mockReturnValue(
        createQueryResult({ state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [], timezone: 'Europe/Vienna' }),
      )

      renderPage()

      expect(screen.getByLabelText(deHr.clock.attendanceDay)).toHaveValue('01.09.2026')
    } finally {
      vi.useRealTimers()
    }
  })

  it('reloads team attendance and leave for the selected day', () => {
    setupMocks('ADMIN')
    renderPage()

    fireEvent.change(screen.getByLabelText(deHr.clock.attendanceDay), { target: { value: '20.08.2026' } })
    expect(apiMocks.useHrAttendance).toHaveBeenCalledWith('2026-08-20', '2026-08-20')
    expect(apiMocks.useTeamLeave).toHaveBeenCalledWith('2026-08-20', '2026-08-20')
  })

  it('shows only events of the selected employee in the attendance table', () => {
    setupMocks('ADMIN')
    apiMocks.useHrAttendance.mockReturnValue(
      createQueryResult([
        { ...todayEvents[0], id: 'own', occurredAt: '2026-08-23T10:15:00+02:00' },
        { ...todayEvents[0], id: 'other', employeeId: secondEmployee.id, occurredAt: '2026-08-23T09:30:00+02:00' },
      ]),
    )

    renderPage()

    const table = within(screen.getByTestId('attendance-table'))
    expect(table.getByText('10:15')).toBeInTheDocument()
    expect(table.queryByText('09:30')).not.toBeInTheDocument()
  })

  it('shows an alert and a toast when attendance fails to load', () => {
    setupMocks('ADMIN')
    apiMocks.useHrAttendance.mockReturnValue(createQueryResult(undefined, { error: serverError }))

    renderPage()

    expect(screen.getByText(deHr.clock.attendanceUnavailable)).toBeInTheDocument()
    expect(toast.error).toHaveBeenCalledWith(
      getErrorMessage(serverError, deHr.clock.toast.loadAttendanceFailed),
    )
  })

  describe('AUT-1382 day summary', () => {
    const closedDay = { workMinutes: 550, pauseMinutes: 30, doctorMinutes: 45, runningSince: null, breakMissing: false }

    it('shows work, break and doctor time as h:mm for the own day', () => {
      apiMocks.useHrMeClock.mockReturnValue(
        createQueryResult({ timezone: 'Europe/Vienna', state: 'CLOCKED_OUT', lastEvent: null, todayEvents, summary: closedDay }),
      )
      renderPage()

      expect(within(screen.getByTestId('summary-work')).getByText('9:10 h')).toBeInTheDocument()
      expect(within(screen.getByTestId('summary-pause')).getByText('0:30 h')).toBeInTheDocument()
      expect(within(screen.getByTestId('summary-doctor')).getByText('0:45 h')).toBeInTheDocument()
      expect(screen.queryByTestId('summary-running')).not.toBeInTheDocument()
      expect(screen.queryByTestId('summary-break-missing')).not.toBeInTheDocument()
    })

    it('shows the running time since clock-in and the missing break hint', () => {
      apiMocks.useHrMeClock.mockReturnValue(
        createQueryResult({
          timezone: 'Europe/Vienna',
          state: 'CLOCKED_IN',
          lastEvent: todayEvents[0],
          todayEvents: [todayEvents[0]],
          summary: { ...closedDay, workMinutes: 400, pauseMinutes: 0, runningSince: '2026-08-23T08:05:00+02:00', breakMissing: true },
        }),
      )
      renderPage()

      expect(screen.getByTestId('summary-running')).toHaveTextContent('Läuft seit 08:05')
      expect(screen.getByTestId('summary-break-missing')).toHaveTextContent('Pause zu kurz: 0:00 von 0:30 h')
    })

    it('shows the selected day totals for a manager and a fallback text when they fail', () => {
      setupMocks('OWNER')
      apiMocks.useHrAttendanceSummary.mockReturnValue(createQueryResult(closedDay))
      const { unmount } = renderPage()
      expect(within(screen.getAllByTestId('summary-work').at(-1) as HTMLElement).getByText('9:10 h')).toBeInTheDocument()
      unmount()

      apiMocks.useHrAttendanceSummary.mockReturnValue(createQueryResult(undefined, { error: new Error('boom') }))
      renderPage()
      expect(screen.getByTestId('summary-unavailable')).toHaveTextContent(deHr.clock.summary.unavailable)
    })
  })

  it('AUT-1385: WHEN the URL carries employee and day THEN exactly that view opens', () => {
    setupMocks('ADMIN')
    renderPage(`/hr/clock?employee=${secondEmployee.id}&day=2026-12-05`)

    expect(screen.getByLabelText(deHr.clock.employee)).toHaveValue(secondEmployee.id)
    expect(screen.getByLabelText(deHr.clock.attendanceDay)).toHaveValue('05.12.2026')
    expect(apiMocks.useHrAttendance).toHaveBeenCalledWith('2026-12-05', '2026-12-05')
  })

  it('AUT-1385: WHEN the URL carries an invalid day THEN today is used', () => {
    setupMocks('ADMIN')
    renderPage('/hr/clock?day=2026-13-45')

    expect(screen.getByLabelText(deHr.clock.employee)).toHaveValue(linkedEmployee.id)
    expect(screen.getByLabelText(deHr.clock.attendanceDay)).toHaveValue('23.08.2026')
  })

  it('AUT-2998: WHEN the URL carries an unknown employee THEN a not-found hint shows and nobody else is selected', () => {
    setupMocks('ADMIN')
    renderPage('/hr/clock?employee=does-not-exist')

    expect(screen.getByTestId('clock-employee-not-found')).toHaveTextContent(deHr.clock.employeeNotFound.title)
    expect(screen.getByLabelText(deHr.clock.employee)).toHaveValue('')
    expect(screen.queryByTestId('attendance-employee-heading')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deHr.punchBar.pause })).toBeDisabled()
  })

  it.each([
    ['still loading', { isLoading: true }],
    ['failed to load', { isError: true, error: new Error('employees down') }],
  ])('AUT-2998: WHEN the employee list is %s THEN a requested employee never falls back to another person', (_label, overrides) => {
    setupMocks('ADMIN')
    apiMocks.useEmployees.mockReturnValue(createQueryResult(undefined, overrides))
    renderPage(`/hr/clock?employee=${secondEmployee.id}`)

    expect(screen.getByLabelText(deHr.clock.employee)).toHaveValue('')
    expect(screen.queryByTestId('attendance-employee-heading')).not.toBeInTheDocument()
    expect(screen.queryByTestId('clock-employee-not-found')).not.toBeInTheDocument()
    expect(screen.queryByText(deHr.clock.todayTimeline)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deHr.punchBar.pause })).toBeDisabled()
  })

  it('AUT-2998: WHEN the URL carries an inactive employee THEN exactly that employee opens, clock-in is blocked with a reason', () => {
    setupMocks('ADMIN')
    apiMocks.useEmployees.mockReturnValue(
      createQueryResult({ data: [linkedEmployee, { ...secondEmployee, isActive: false }], meta: { total: 2 } }),
    )
    renderPage(`/hr/clock?employee=${secondEmployee.id}&day=2026-12-05`)

    const select = screen.getByLabelText(deHr.clock.employee)
    expect(select).toHaveValue(secondEmployee.id)
    expect(within(select).getByRole('option', { name: `${secondEmployee.name} (${deHr.clock.inactiveSuffix})` })).toBeInTheDocument()
    expect(screen.getByTestId('attendance-employee-heading')).toHaveTextContent(secondEmployee.name)
    expect(screen.getByRole('button', { name: deHr.punchBar.clockIn })).toBeDisabled()
    expect(screen.getByText(deHr.punchBar.clockInInactive)).toBeInTheDocument()
    expect(apiMocks.useEmployees).toHaveBeenCalledWith(expect.objectContaining({ includeInactive: true, fetchAll: true }))
  })

  it('AUT-4928: staff of another site is missing in the selection, the day overview, the month and the limits', () => {
    setupMocks('OWNER')
    apiMocks.useEmployees.mockImplementation((options: { ownSites?: boolean }) =>
      createQueryResult({ data: options.ownSites ? [linkedEmployee] : [linkedEmployee, secondEmployee], meta: { total: 1 } }),
    )
    renderPage()

    expect(screen.getByTestId('team-attendance-overview')).toHaveTextContent(linkedEmployee.name)
    for (const view of [deHr.clock.view.day, deHr.clock.view.month, deHr.clock.view.rules]) {
      fireEvent.click(screen.getByRole('button', { name: view }))
      expect(screen.queryAllByText(new RegExp(secondEmployee.name))).toEqual([])
    }
  })

  it('AUT-4919: read without punch (management template) shows the team, the picker and no write control', () => {
    apiMocks.useAccess.mockReturnValue(accessWith(['employee.read', 'hr.attendance.read', 'hr.attendance.report.read']))
    apiMocks.activeRole.current = ''
    renderPage(`/hr/clock?employee=${linkedEmployee.id}&day=2026-08-23`)

    expect(screen.getByTestId('team-attendance-overview')).toBeInTheDocument()
    expect(within(screen.getByTestId('hr-clock-manager-actions')).getByRole('combobox')).toBeInTheDocument()
    for (const name of [punch.clockIn, punch.pause, punch.clockOut, deHr.clock.addShift, deHr.clock.addEntry, deHr.clock.correctEntry, deHr.clock.cancelEntry]) {
      expect(screen.queryByRole('button', { name }), name).not.toBeInTheDocument()
    }
  })

  it('AUT-4919: read with punch (workshop manager template) keeps the writes but has no limits view', () => {
    apiMocks.useAccess.mockReturnValue(accessWith(['employee.read', 'hr.attendance.read', 'hr.attendance.punch']))
    apiMocks.activeRole.current = ''
    renderPage('/hr/clock?view=rules')

    expect(screen.getByRole('button', { name: deHr.clock.addEntry })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deHr.clock.view.day })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: deHr.clock.view.rules })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: deHr.clock.rules.title })).not.toBeInTheDocument()
  })

  it('AUT-3010: the manager switches to the limits view and back to the day', () => {
    setupMocks('OWNER')
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: deHr.clock.view.rules }))
    expect(screen.getByRole('heading', { name: deHr.clock.rules.title })).toBeInTheDocument()
    expect(screen.queryByTestId('team-attendance-overview')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deHr.clock.view.day }))
    expect(screen.getByTestId('team-attendance-overview')).toBeInTheDocument()
  })

  it.each([
    ['without an entry', false],
    ['with an entry', true],
  ])('AUT-2998: WHEN an inactive employee is %s THEN day overview, month table and CSV follow', (_label, hasEntry) => {
    setupMocks('ADMIN')
    apiMocks.useEmployees.mockReturnValue(
      createQueryResult({ data: [linkedEmployee, inactiveEmployee], meta: { total: 2 } }),
    )
    const events = hasEntry
      ? [...todayEvents, { ...todayEvents[0], id: 'event-former', employeeId: inactiveEmployee.id }]
      : todayEvents
    apiMocks.useHrAttendance.mockReturnValue(createQueryResult(events))
    // The API returns a day total with its shift for every clock-in; the CSV takes its times from there.
    apiMocks.useHrAttendanceDayTotals.mockReturnValue(
      createQueryResult(
        events.map(({ employeeId, occurredAt }) => ({
          employeeId,
          day: occurredAt.slice(0, 10),
          shifts: [{ startAt: occurredAt, endAt: null, workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, running: true }],
          workMinutes: 0,
          pauseMinutes: 0,
          doctorMinutes: 0,
          nightMinutes: 0,
          breakMissing: false,
          incomplete: false,
        })),
      ),
    )
    const times = hasEntry ? 1 : 0

    renderPage()

    const overview = screen.getByTestId('team-attendance-overview')
    expect(within(overview).getByRole('button', { name: linkedEmployee.name })).toBeInTheDocument()
    expect(
      within(overview).queryAllByRole('button', { name: `${inactiveEmployee.name} (${deHr.clock.inactiveSuffix})` }),
    ).toHaveLength(times)

    cleanup()
    renderPage('/hr/clock?view=month&month=2026-08')

    const table = screen.getByTestId('attendance-table')
    expect(within(table).getByText(linkedEmployee.name)).toBeInTheDocument()
    expect(within(table).queryAllByText(inactiveEmployee.name)).toHaveLength(times)

    fireEvent.click(screen.getByTestId('month-attendance-export'))

    const [csv] = apiMocks.downloadCsv.mock.calls[0] as [string]
    expect(csv).toContain(linkedEmployee.name)
    expect(csv.includes(inactiveEmployee.name)).toBe(hasEntry)
  })

  it.each([
    ['is still loading', { isLoading: true }],
    ['failed with a 500', { error: Object.assign(new Error('Server exploded'), { status: 500 }) }],
  ])('AUT-2998: WHEN the own profile %s THEN nobody is preselected and a punch reaches no one', (_label, overrides) => {
    const { punchEmployeeClock, punchClock } = setupMocks('ADMIN')
    apiMocks.useHrMe.mockReturnValue(createQueryResult(undefined, overrides))
    apiMocks.useEmployees.mockReturnValue(createQueryResult({ data: [secondEmployee], meta: { total: 1 } }))
    // Like the real query: a disabled one has no data.
    apiMocks.useAttendanceHints.mockImplementation((_params: unknown, options?: { enabled?: boolean }) =>
      createQueryResult(options?.enabled === false ? undefined : [{ employeeId: secondEmployee.id, weeks: [], hints: [] }]),
    )

    renderPage()

    expect(screen.getByLabelText(deHr.clock.employee)).toHaveValue('')
    const clockIn = screen.getByRole('button', { name: deHr.punchBar.clockIn })
    expect(clockIn).toBeDisabled()
    fireEvent.click(clockIn)
    expect(punchEmployeeClock).not.toHaveBeenCalled()
    expect(punchClock).not.toHaveBeenCalled()
    const dayHintCalls = apiMocks.useAttendanceHints.mock.calls.filter(([params]) => params.employeeId === '')
    expect(dayHintCalls.length).toBeGreaterThan(0)
    expect(dayHintCalls.every(([, options]) => options?.enabled === false)).toBe(true)
    expect(screen.queryByTestId('attendance-day-hints')).not.toBeInTheDocument()
  })

  it('WHEN the shown shift is running THEN the day hints are refreshed with it', () => {
    setupMocks('ADMIN')
    apiMocks.useHrAttendanceSummary.mockReturnValue(createQueryResult({ runningSince: '2026-12-05T06:00:00.000Z' }))

    renderPage()

    expect(apiMocks.useAttendanceHints).toHaveBeenLastCalledWith(
      expect.objectContaining({ employeeId: linkedEmployee.id }),
      { enabled: true, running: true },
    )
  })

  it.each([
    ['the employee id is unknown', {}],
    ['the employee list failed', { isError: true, error: new Error('employees down') }],
  ])('AUT-2998: WHEN %s THEN the month view still shows', (_label, overrides) => {
    setupMocks('ADMIN')
    apiMocks.useEmployees.mockReturnValue(createQueryResult({ data: [linkedEmployee], meta: { total: 1 } }, overrides))

    renderPage('/hr/clock?view=month&employee=does-not-exist')

    expect(screen.getByTestId('month-attendance-label')).toBeInTheDocument()
    expect(screen.queryByTestId('clock-employee-not-found')).not.toBeInTheDocument()
  })

  it('AUT-1385: WHEN employee and day are changed THEN both are written to the URL', () => {
    setupMocks('ADMIN')
    renderPage()

    fireEvent.change(screen.getByLabelText(deHr.clock.employee), { target: { value: secondEmployee.id } })
    fireEvent.change(screen.getByLabelText(deHr.clock.attendanceDay), { target: { value: '05.12.2026' } })

    const search = new URLSearchParams(screen.getByTestId('location-search').textContent ?? '')
    expect(search.get('employee')).toBe(secondEmployee.id)
    expect(search.get('day')).toBe('2026-12-05')
  })

  it('AUT-1385: WHEN "Prüfen" is clicked on another employee\'s auto-closed shift THEN URL and select show that employee and day', () => {
    setupMocks('ADMIN')
    apiMocks.useHrAttendance.mockReturnValue(
      createQueryResult([
        {
          id: 'auto-1',
          employeeId: secondEmployee.id,
          type: 'CLOCK_OUT' as const,
          source: 'AUTO_SHIFT_CLOSE' as const,
          occurredAt: '2026-08-20T23:59:00+02:00',
          createdAt: '2026-08-20T23:59:00+02:00',
          needsReview: true,
        },
      ]),
    )
    renderPage()

    fireEvent.click(within(screen.getByTestId('auto-closed-review')).getByRole('button', { name: deHr.clock.review.open }))

    const search = new URLSearchParams(screen.getByTestId('location-search').textContent ?? '')
    expect(search.get('employee')).toBe(secondEmployee.id)
    expect(search.get('day')).toBe('2026-08-20')
    expect(screen.getByLabelText(deHr.clock.employee)).toHaveValue(secondEmployee.id)
    expect(screen.getByLabelText(deHr.clock.attendanceDay)).toHaveValue('20.08.2026')
  })
})

describe('HrClockPage for ACCOUNTING (AUT-3018)', () => {
  const context = {
    timezone: 'Europe/Vienna',
    employees: [
      { id: linkedEmployee.id, name: linkedEmployee.name, isActive: true },
      { id: inactiveEmployee.id, name: inactiveEmployee.name, isActive: false },
    ],
  }
  const month = '2026-08'
  const events = [{ ...todayEvents[0], employeeId: inactiveEmployee.id }]

  beforeEach(() => {
    setupMocks()
    apiMocks.useAccess.mockReturnValue(accessForRole('ACCOUNTING'))
    apiMocks.useHrAttendance.mockReturnValue(createQueryResult(events))
    apiMocks.useHrAttendanceDayTotals.mockReturnValue(
      createQueryResult([{ employeeId: inactiveEmployee.id, day: '2026-08-23', workMinutes: 60, pauseMinutes: 0, doctorMinutes: 0, nightMinutes: 0, incomplete: false, breakMissing: false, shifts: [] }]),
    )
    apiMocks.useHrAttendanceReportContext.mockReturnValue(createQueryResult(context))
  })

  it('WHEN ACCOUNTING opens the page THEN the month and CSV show and nothing can be changed', () => {
    renderPage(`/hr/clock?view=month&month=${month}`)

    expect(screen.getByRole('heading', { name: deHr.clock.month.title })).toBeInTheDocument()
    const table = screen.getByTestId('attendance-table')
    expect(table).toHaveTextContent(linkedEmployee.name)
    expect(table).toHaveTextContent(inactiveEmployee.name)
    for (const name of Object.values(punch).filter((value) => typeof value === 'string')) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    expect(screen.getByRole('button', { name: deHr.clock.view.month })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('month-attendance-export'))
    expect(apiMocks.downloadCsv).toHaveBeenCalledWith(expect.stringContaining(inactiveEmployee.name), `anwesenheit_monat_${month}.csv`)

    fireEvent.click(screen.getByTestId('month-attendance-export-totals'))
    expect(apiMocks.downloadCsv).toHaveBeenCalledWith(expect.stringContaining(inactiveEmployee.name), `anwesenheit_summen_${month}.csv`)
  })

  it('WHEN ACCOUNTING switches from the own clock to Monat THEN the team report shows', () => {
    renderPage('/hr/clock')
    expect(screen.getByRole('button', { name: punch.clockIn })).toBeDisabled()
    expect(screen.queryByRole('heading', { name: deHr.clock.month.title })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deHr.clock.view.month }))

    expect(screen.getByRole('heading', { name: deHr.clock.month.title })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: punch.clockIn })).not.toBeInTheDocument()
  })

  it('does not ask for the employee list or the own clock', () => {
    renderPage('/hr/clock?view=month')

    expect(screen.getByTestId('month-attendance-label')).toBeInTheDocument()
    expect(apiMocks.useEmployees).not.toHaveBeenCalled()
    expect(apiMocks.useHrMe).not.toHaveBeenCalled()
    expect(apiMocks.useHrMeClock).not.toHaveBeenCalled()
  })

  it.each([
    ['loading', createQueryResult(undefined, { isLoading: true }), 'hr-report-skeleton'],
    ['failed', createQueryResult(undefined, { error: new Error('kaputt') }), null],
  ])('WHEN the employee names are %s THEN no export is offered', (_state, result, skeleton) => {
    apiMocks.useHrAttendanceReportContext.mockReturnValue(result)
    renderPage('/hr/clock?view=month')

    expect(screen.queryByTestId('month-attendance-export')).not.toBeInTheDocument()
    if (skeleton) expect(screen.getByTestId(skeleton)).toBeInTheDocument()
    else expect(screen.getByRole('alert')).toHaveTextContent(deHr.clock.attendanceUnavailable)
  })

  it.each(['SALES', 'TECH'] as const)('WHEN %s opens the month view THEN no team report shows', (role) => {
    apiMocks.useAccess.mockReturnValue(accessForRole(role))
    renderPage('/hr/clock?view=month')

    expect(screen.queryByRole('heading', { name: deHr.clock.month.title })).not.toBeInTheDocument()
    expect(apiMocks.useHrAttendanceReportContext).not.toHaveBeenCalled()
  })
})
