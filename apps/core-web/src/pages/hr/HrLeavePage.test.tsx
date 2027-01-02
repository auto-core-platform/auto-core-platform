import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole, accessWith } from '@/access/test-access'
import { toast } from 'sonner'

import { formatLocalDateInZone } from '@/lib/format'
import deHr from '../../../../../locales/de/hr.json'
import { approxLeaveDays } from '@/lib/hr-leave-minutes'
import { formatNumber } from '@/lib/format'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { areHrLeavePageActionsHidden } from '@/features/actions/hr-actions'
import { registerGermanUiForTests } from '@/test/german-ui'
import HrLeavePage from './HrLeavePage'

registerGermanUiForTests()

// Matches apps/core-api/test/tenant-test-utils.ts
const HR_TEST_ANNUAL_LEAVE_MINUTES = 12875
const HR_TEST_REMAINING_AFTER_WEEK_MINUTES = 10025
const HR_TEST_TWO_DAY_LEAVE_MINUTES = 1030
const TEST_TIMEZONE = 'Europe/Vienna'

function getTenantDate(timezone: string, date = new Date()): string {
  return formatLocalDateInZone(date, timezone)
}

function addTenantDays(timezone: string, days: number, from = new Date()): string {
  const shifted = new Date(from)
  shifted.setDate(shifted.getDate() + days)
  return getTenantDate(timezone, shifted)
}

function futureCancelableBookingDates(timezone = TEST_TIMEZONE) {
  const startOn = addTenantDays(timezone, 7)
  const endOn = addTenantDays(timezone, 8)
  return { startOn, endOn }
}

const cancelableBookingDates = futureCancelableBookingDates()

const apiMocks = vi.hoisted(() => ({
  useAccess: vi.fn(),
  useHrMe: vi.fn(),
  useMyLeave: vi.fn(),
  useTeamLeave: vi.fn(),
  useCancelLeave: vi.fn(),
  useEmployees: vi.fn(),
}))

vi.mock('@/access/use-access', () => ({ useAccess: apiMocks.useAccess }))
vi.mock('@/api/hr', () => ({
  useHrMe: apiMocks.useHrMe,
  useMyLeave: apiMocks.useMyLeave,
  useTeamLeave: apiMocks.useTeamLeave,
  useCancelLeave: apiMocks.useCancelLeave,
}))
vi.mock('@/components/hr/LeavePendingRequests', () => ({
  LeavePendingSection: () => <div data-testid='leave-pending-section' />,
}))
vi.mock('@/components/hr/useMonthHolidays', () => ({ useMonthHolidays: () => [] }))
vi.mock('@/api/employees', () => ({ useEmployees: apiMocks.useEmployees }))
vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}))
vi.mock('@/components/hr/TeamLeaveMonthGrid', () => ({
  TeamLeaveMonthGrid: ({
    canBook,
    employees,
  }: {
    canBook: boolean
    employees: { id: string; remainingLeave?: { minutes: number; year: number } }[]
  }) => (
    <div
      data-testid='team-leave-grid'
      data-can-book={String(canBook)}
      data-remaining={JSON.stringify(employees.map(({ id, remainingLeave }) => [id, remainingLeave]))}
    />
  ),
}))
vi.mock('@/components/hr/LeaveBookingSheet', () => ({
  LeaveBookingSheet: ({ open, timezone }: { open: boolean; timezone?: string }) => (
    <div data-testid='leave-booking-sheet' data-open={String(open)} data-timezone={timezone ?? ''} />
  ),
}))
vi.mock('@/components/data-table/DataTable', () => ({
  DataTable: ({
    data,
    rowBehaviour,
  }: {
    data: Array<{ id: string; startOn: string; minutesCharged: number; note?: string | null }>
    rowBehaviour?: {
      getRowContextActions?: (row: {
        id: string
        startOn: string
        minutesCharged: number
        note?: string | null
      }) => Array<{
        label: string
        onClick: () => void
      }>
    }
  }) => (
    <div data-testid='leave-table'>
      {data.map((row) => (
        <div key={row.id} data-testid='leave-row'>
          <span>{row.startOn}</span>
          <span>{row.minutesCharged}</span>
          <span data-testid='leave-row-note'>{row.note}</span>
          {rowBehaviour?.getRowContextActions?.(row).map((action) => (
            <button key={action.label} type='button' onClick={action.onClick}>
              {action.label}
            </button>
          ))}
        </div>
      ))}
    </div>
  ),
}))

const booking = {
  id: 'leave-1',
  employeeId: 'employee-1',
  startOn: cancelableBookingDates.startOn,
  endOn: cancelableBookingDates.endOn,
  status: 'BOOKED' as const,
  minutesCharged: HR_TEST_TWO_DAY_LEAVE_MINUTES,
  note: 'Trip',
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
}

function setupPage(
  role: 'OWNER' | 'ADMIN' | 'SALES' | 'ACCOUNTING' = 'OWNER',
  bookings: typeof booking[] = [booking],
) {
  const cancelLeave = vi.fn()
  apiMocks.useAccess.mockReturnValue(accessForRole(role))
  apiMocks.useHrMe.mockReturnValue({
    data: {
      employee: { id: 'employee-1', name: 'Ada Lovelace', role: 'SERVICE_ADVISOR' },
      remainingLeaveMinutes: HR_TEST_REMAINING_AFTER_WEEK_MINUTES,
      averageWorkdayMinutes: 515,
      timezone: 'Europe/Vienna',
    },
    isLoading: false,
    error: null,
  })
  apiMocks.useMyLeave.mockReturnValue({
    data: {
      allowanceMinutes: HR_TEST_ANNUAL_LEAVE_MINUTES,
      carryoverMinutes: 0,
      remainingMinutes: HR_TEST_REMAINING_AFTER_WEEK_MINUTES,
      bookings,
    },
  })
  apiMocks.useTeamLeave.mockReturnValue({ data: [booking] })
  apiMocks.useEmployees.mockReturnValue({
    data: {
      data: [{ id: 'employee-1', name: 'Ada Lovelace', role: 'SERVICE_ADVISOR', remainingLeaveMinutes: 2160, leaveBalanceYear: 2026 }],
    },
  })
  apiMocks.useCancelLeave.mockReturnValue({ mutate: cancelLeave, isPending: false })

  return { cancelLeave }
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('HrLeavePage', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-24T12:00:00.000Z'))
  })
  it('AUT-4919: a reader without own-leave rights (management template) sees the team calendar without booking', () => {
    setupPage()
    apiMocks.useAccess.mockReturnValue(accessWith(['employee.read', 'hr.leave.read']))
    apiMocks.useHrMe.mockReturnValue({ data: undefined, isLoading: false, error: { status: 403 } })

    render(
      <MemoryRouter>
        <HrLeavePage />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('team-leave-grid')).toHaveAttribute('data-can-book', 'false')
    expect(screen.getByRole('button', { name: deHr.leave.nextMonth })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deHr.leave.bookLeave })).not.toBeInTheDocument()
    expect(screen.queryByText(deHr.leave.missingEmployee.title)).not.toBeInTheDocument()
    expect(screen.queryByTestId('leave-table')).not.toBeInTheDocument()
    expect(areHrLeavePageActionsHidden()).toBe(false)
  })

  it('sorts own leave bookings by note', () => {
    const bookingWithLaterNote = { ...booking, id: 'leave-zulu', startOn: '2026-08-26', note: 'Zulu' }
    const bookingWithEarlierNote = { ...booking, id: 'leave-alpha', startOn: '2026-08-27', note: 'Alpha' }
    setupPage('SALES', [bookingWithLaterNote, bookingWithEarlierNote])

    render(
      <MemoryRouter initialEntries={['/hr/leave?sortField=note&sortDirection=asc']}>
        <HrLeavePage />
      </MemoryRouter>,
    )

    expect(screen.getAllByTestId('leave-row-note').map((note) => note.textContent)).toEqual(['Alpha', 'Zulu'])
  })

  it('renders the remaining chip, leave action, own booking minutes, and cancellation action', () => {
    const { cancelLeave } = setupPage('SALES')

    render(
      <MemoryRouter>
        <HrLeavePage />
        <EntityActionConfirmHost />
      </MemoryRouter>,
    )

    const remainingDays = formatNumber(approxLeaveDays(HR_TEST_REMAINING_AFTER_WEEK_MINUTES, 515) ?? 0, { maximumFractionDigits: 1 })
    expect(
      screen.getByText(deHr.leave.remaining_other.replace('{{year}}', '2026').replace('{{days}}', remainingDays)),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deHr.leave.bookLeave })).toBeInTheDocument()
    expect(screen.getByTestId('leave-table')).toHaveTextContent(String(HR_TEST_TWO_DAY_LEAVE_MINUTES))
    expect(screen.getByTestId('leave-booking-sheet')).toHaveAttribute('data-timezone', 'Europe/Vienna')

    fireEvent.click(screen.getByRole('button', { name: deHr.leave.cancel }))
    expect(cancelLeave).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: deHr.leave.cancel }))

    expect(cancelLeave).toHaveBeenCalledWith({ id: 'leave-1', reason: undefined }, expect.objectContaining({
      onError: expect.any(Function),
    }))
  })

  it('shows no remaining chip until the profile is known, so the days do not change afterwards', () => {
    setupPage('SALES')
    apiMocks.useHrMe.mockReturnValue({ data: undefined, isLoading: true, error: null })

    render(
      <MemoryRouter>
        <HrLeavePage />
      </MemoryRouter>,
    )

    expect(screen.queryByText(/^Rest 2026:/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deHr.leave.bookLeave })).toBeInTheDocument()
  })

  it('says "Tag" for exactly one day and shows minutes when /hr/me reports no workday length', () => {
    setupPage('SALES')
    apiMocks.useMyLeave.mockReturnValue({ data: { year: 2026, allowanceMinutes: 515, carryoverMinutes: 0, remainingMinutes: 515, bookings: [] } })
    const { unmount } = render(
      <MemoryRouter>
        <HrLeavePage />
      </MemoryRouter>,
    )
    expect(screen.getByText(deHr.leave.remaining_one.replace('{{year}}', '2026').replace('{{days}}', '1'))).toBeInTheDocument()
    unmount()

    apiMocks.useHrMe.mockReturnValue({
      data: { employee: { id: 'employee-1', name: 'Ada Lovelace', role: 'SERVICE_ADVISOR' }, remainingLeaveMinutes: 515, averageWorkdayMinutes: 0, timezone: 'Europe/Vienna' },
      isLoading: false,
      error: null,
    })
    render(
      <MemoryRouter>
        <HrLeavePage />
      </MemoryRouter>,
    )
    expect(screen.getByText(deHr.leave.remainingMinutes.replace('{{year}}', '2026').replace('{{minutes}}', '515'))).toBeInTheDocument()
  })

  it('shows no remaining chip when no balance is known (no employee record linked)', () => {
    setupPage('OWNER')
    apiMocks.useHrMe.mockReturnValue({ data: undefined, isLoading: false, error: Object.assign(new Error('forbidden'), { status: 403 }) })
    apiMocks.useMyLeave.mockReturnValue({ data: undefined, isLoading: false })

    render(
      <MemoryRouter>
        <HrLeavePage />
      </MemoryRouter>,
    )

    expect(screen.queryByText(/^Rest 2026:/)).not.toBeInTheDocument()
  })

  it('opens the booking sheet for OWNER when /hr/me returns 403', () => {
    setupPage('OWNER')
    apiMocks.useHrMe.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: Object.assign(new Error('No employee record linked'), { status: 403 }),
    })
    apiMocks.useEmployees.mockReturnValue({
      data: {
        data: [
          { id: 'employee-2', name: 'Grace Hopper', role: 'MECHANIC' },
          { id: 'employee-1', name: 'Ada Lovelace', role: 'SERVICE_ADVISOR' },
        ],
      },
    })

    render(
      <MemoryRouter>
        <HrLeavePage />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookLeave }))

    expect(screen.getByTestId('leave-booking-sheet')).toHaveAttribute('data-open', 'true')
  })

  it('shows the missing-employee empty state for SALES when /hr/me returns 403', () => {
    setupPage('SALES')
    apiMocks.useHrMe.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: Object.assign(new Error('No employee record linked'), { status: 403 }),
    })

    render(
      <MemoryRouter>
        <HrLeavePage />
      </MemoryRouter>,
    )

    expect(screen.getByText(deHr.leave.missingEmployee.title)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deHr.leave.bookLeave })).not.toBeInTheDocument()
    expect(areHrLeavePageActionsHidden()).toBe(true)
  })

  it('offers ACCOUNTING without an employee record no link to the employees (AUT-3019)', () => {
    setupPage('ACCOUNTING')
    apiMocks.useHrMe.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: Object.assign(new Error('No employee record linked'), { status: 403 }),
    })

    render(
      <MemoryRouter>
        <HrLeavePage />
      </MemoryRouter>,
    )

    expect(screen.getByText(deHr.leave.missingEmployee.title)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: deHr.leave.missingEmployee.link })).not.toBeInTheDocument()
  })

  it('shows a toast when leave cancellation fails', () => {
    const cancelLeave = vi.fn(
      (_id: string, options?: { onError?: (error: Error) => void }) => {
        options?.onError?.(new Error('Cancellation failed'))
      },
    )
    setupPage('SALES')
    apiMocks.useCancelLeave.mockReturnValue({ mutate: cancelLeave, isPending: false })

    render(
      <MemoryRouter>
        <HrLeavePage />
        <EntityActionConfirmHost />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: deHr.leave.cancel }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: deHr.leave.cancel }))

    expect(toast.error).toHaveBeenCalledWith(deHr.leave.toast.cancelFailed)
  })

  it('switches "Mein Urlaub" with its own year picker, also without the team calendar right', () => {
    setupPage('SALES')
    apiMocks.useAccess.mockReturnValue(accessForRole('TECH'))
    render(
      <MemoryRouter>
        <HrLeavePage />
      </MemoryRouter>,
    )
    expect(screen.queryByTestId('team-leave-grid')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deHr.leave.nextYear }))
    expect(apiMocks.useMyLeave).toHaveBeenLastCalledWith(2027)
    expect(screen.getByRole('heading', { name: deHr.leave.myLeave.replace('{{year}}', '2027') })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deHr.leave.previousYear }))
    fireEvent.click(screen.getByRole('button', { name: deHr.leave.previousYear }))
    expect(apiMocks.useMyLeave).toHaveBeenLastCalledWith(2025)
  })

  it('lets OWNER book from the team grid but keeps SALES read-only', () => {
    setupPage('OWNER')
    const { rerender } = render(
      <MemoryRouter>
        <HrLeavePage />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('team-leave-grid')).toHaveAttribute('data-can-book', 'true')

    setupPage('SALES')
    rerender(
      <MemoryRouter>
        <HrLeavePage />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('team-leave-grid')).toHaveAttribute('data-can-book', 'false')
  })

  it('AUT-1437: hands the remaining leave of all employees from the employee list to the grid', () => {
    setupPage('OWNER')
    render(
      <MemoryRouter>
        <HrLeavePage />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('team-leave-grid')).toHaveAttribute(
      'data-remaining',
      '[["employee-1",{"minutes":2160,"year":2026}]]',
    )
  })

  it('AUT-4928: the leave calendar has no row for staff of another site', () => {
    setupPage('OWNER')
    const own = apiMocks.useEmployees()
    const [first] = own.data.data
    const everybody = { ...own, data: { ...own.data, data: [first, { ...first, id: 'employee-other-site' }] } }
    apiMocks.useEmployees.mockImplementation((options: { ownSites?: boolean }) => (options.ownSites ? own : everybody))
    render(
      <MemoryRouter>
        <HrLeavePage />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('team-leave-grid')).toHaveAttribute(
      'data-remaining',
      '[["employee-1",{"minutes":2160,"year":2026}]]',
    )
  })

  it('AUT-2388: ACCOUNTING loads neither the employee list nor a work schedule, yet still sees own rest', () => {
    setupPage('ACCOUNTING')
    render(
      <MemoryRouter>
        <HrLeavePage />
      </MemoryRouter>,
    )
    expect(apiMocks.useEmployees).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }))
    expect(screen.getByRole('button', { name: deHr.leave.bookLeave })).toBeInTheDocument()
    expect(screen.getByText(/^Rest 2026:/)).toBeInTheDocument()
  })

  it('AUT-2388: OWNER (employee.read) still loads the employee list', () => {
    setupPage('OWNER')
    render(
      <MemoryRouter>
        <HrLeavePage />
      </MemoryRouter>,
    )
    expect(apiMocks.useEmployees).toHaveBeenCalledWith(expect.objectContaining({ enabled: true, fetchAll: true }))
  })

  function renderPage() {
    return render(
      <MemoryRouter>
        <HrLeavePage />
      </MemoryRouter>,
    )
  }
  const failed = (status = 500) => ({
    data: undefined,
    isLoading: false,
    isError: true,
    error: Object.assign(new Error('boom'), { status }),
    refetch: vi.fn(),
  })

  it('AUT-3085: replaces the team calendar with an error and retry when team leave fails, rest stays usable', () => {
    setupPage('OWNER')
    const teamLeave = failed()
    apiMocks.useTeamLeave.mockReturnValue(teamLeave)
    renderPage()

    const alert = screen.getByTestId('leave-load-error-team')
    expect(alert).toHaveTextContent(deHr.leave.loadError.team)
    expect(screen.queryByTestId('team-leave-grid')).not.toBeInTheDocument()
    expect(screen.getByTestId('leave-table')).toBeInTheDocument()
    fireEvent.click(within(alert).getByRole('button', { name: deHr.leave.mechanic.retry }))
    expect(teamLeave.refetch).toHaveBeenCalledTimes(1)
  })

  it('AUT-3085: shows the team error when the employee list fails, so no empty calendar without rows', () => {
    setupPage('OWNER')
    const employees = failed()
    apiMocks.useEmployees.mockReturnValue(employees)
    renderPage()

    const alert = screen.getByTestId('leave-load-error-team')
    expect(screen.queryByTestId('team-leave-grid')).not.toBeInTheDocument()
    fireEvent.click(within(alert).getByRole('button', { name: deHr.leave.mechanic.retry }))
    expect(employees.refetch).toHaveBeenCalledTimes(1)
  })

  it('AUT-3085: shows the calendar without error only when loading succeeded, also with no absence', () => {
    setupPage('OWNER')
    apiMocks.useTeamLeave.mockReturnValue({ data: [], isLoading: false, isError: false })
    renderPage()

    expect(screen.getByTestId('team-leave-grid')).toBeInTheDocument()
    expect(screen.queryByTestId('leave-load-error-team')).not.toBeInTheDocument()
  })

  it('AUT-3085: shows no calendar while team leave is still loading', () => {
    setupPage('OWNER')
    apiMocks.useTeamLeave.mockReturnValue({ data: undefined, isLoading: true, isError: false })
    renderPage()

    expect(screen.queryByTestId('team-leave-grid')).not.toBeInTheDocument()
  })

  it('AUT-3085: replaces "Mein Urlaub" with an error and retry when it fails', () => {
    setupPage('SALES')
    const myLeave = failed()
    apiMocks.useMyLeave.mockReturnValue(myLeave)
    renderPage()

    const alert = screen.getByTestId('leave-load-error-own')
    expect(alert).toHaveTextContent(deHr.leave.loadError.own)
    expect(screen.queryByTestId('leave-table')).not.toBeInTheDocument()
    expect(screen.getByTestId('team-leave-grid')).toBeInTheDocument()
    fireEvent.click(within(alert).getByRole('button', { name: deHr.leave.mechanic.retry }))
    expect(myLeave.refetch).toHaveBeenCalledTimes(1)
  })

  it('AUT-3085: keeps the empty own list on 403 (no employee record), no load error', () => {
    setupPage('OWNER')
    apiMocks.useMyLeave.mockReturnValue(failed(403))
    renderPage()

    expect(screen.queryByTestId('leave-load-error-own')).not.toBeInTheDocument()
    expect(screen.getByTestId('leave-table')).toBeInTheDocument()
  })
})
