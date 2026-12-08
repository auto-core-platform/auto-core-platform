import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { TFunction } from 'i18next'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { createHrLeaveCancelAction } from '@/features/actions/hr-actions'
import { i18n } from '@/lib/i18n'
import { LeaveBookingSheet } from './LeaveBookingSheet'

registerGermanUiForTests()

const apiMocks = vi.hoisted(() => ({
  useCreateLeave: vi.fn(),
  useCreateEmployeeLeave: vi.fn(),
  useLeavePreview: vi.fn(),
}))

const holidayMocks = vi.hoisted(() => ({ useWorkshopHolidays: vi.fn() }))

const session = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))

vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(session.role),
}))

vi.mock('@/api/hr', () => ({
  useCreateLeave: apiMocks.useCreateLeave,
  useCreateEmployeeLeave: apiMocks.useCreateEmployeeLeave,
  useLeavePreview: apiMocks.useLeavePreview,
}))

vi.mock('@/api/workshop', () => ({
  useWorkshopHolidays: holidayMocks.useWorkshopHolidays,
}))

function holidaysResult(data: Array<{ id: string }>) {
  return { isSuccess: true, data: { data } }
}

const foreignBooking = {
  id: 'leave-9',
  employeeId: 'employee-2',
  startOn: '2026-12-21',
  endOn: '2026-12-31',
  status: 'BOOKED' as const,
  minutesCharged: 5000,
  note: 'Reise',
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
}

const employees = [
  { id: 'employee-1', name: 'Ada Lovelace', role: 'SERVICE_ADVISOR' as const },
  { id: 'employee-2', name: 'Grace Hopper', role: 'MECHANIC' as const },
]

function setupMutations() {
  const createLeave = vi.fn().mockResolvedValue({ id: 'leave-1' })
  const createEmployeeLeave = vi.fn().mockResolvedValue({ id: 'leave-2' })

  apiMocks.useCreateLeave.mockReturnValue({ mutateAsync: createLeave, isPending: false })
  apiMocks.useCreateEmployeeLeave.mockReturnValue({
    mutateAsync: createEmployeeLeave,
    isPending: false,
  })

  return { createLeave, createEmployeeLeave }
}

function renderSheet(props: Partial<React.ComponentProps<typeof LeaveBookingSheet>> = {}) {
  return render(
    <MemoryRouter>
      <LeaveBookingSheet
        open
        onOpenChange={vi.fn()}
        employee={employees[0]}
        employees={employees}
        initialStartOn='2026-12-21'
        initialEndOn='2026-12-31'
        {...props}
      />
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('LeaveBookingSheet', () => {
  beforeEach(() => {
    holidayMocks.useWorkshopHolidays.mockReturnValue(holidaysResult([{ id: 'h-1' }]))
    apiMocks.useLeavePreview.mockReturnValue({ data: undefined, isError: false })
  })

  it('defaults the date range to the tenant-local date', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-23T23:30:00.000Z'))
    setupMutations()

    session.role = 'SALES'
    renderSheet({ initialStartOn: undefined, initialEndOn: undefined, timezone: 'Europe/Vienna' })

    expect(screen.getByLabelText(deHr.leave.bookingSheet.start)).toHaveValue('2026-08-24')
    expect(screen.getByLabelText(deHr.leave.bookingSheet.end)).toHaveValue('2026-08-24')
  })

  it('submits self leave with the date range and note', async () => {
    const { createLeave } = setupMutations()
    const onOpenChange = vi.fn()

    session.role = 'SALES'
    renderSheet({ onOpenChange, initialStartOn: '2026-08-24', initialEndOn: '2026-08-25' })

    fireEvent.change(screen.getByLabelText(deHr.leave.bookingSheet.note), { target: { value: 'Summer trip' } })
    fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookLeave }))

    await waitFor(() => {
      expect(createLeave).toHaveBeenCalledWith({
        startOn: '2026-08-24',
        endOn: '2026-08-25',
        note: 'Summer trip',
      })
    })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('submits manager leave with the selected employee id', async () => {
    const { createEmployeeLeave } = setupMutations()

    session.role = 'ADMIN'
    renderSheet({ initialEmployeeId: 'employee-2', initialStartOn: '2026-09-01', initialEndOn: '2026-09-01' })

    fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookLeave }))

    await waitFor(() => {
      expect(createEmployeeLeave).toHaveBeenCalledWith({
        employeeId: 'employee-2',
        startOn: '2026-09-01',
        endOn: '2026-09-01',
      })
    })
  })

  it.each([400, 409] as const)('keeps the sheet open and displays a translated status message for HTTP %s', async (status) => {
    const expectedMessage =
      status === 409
        ? 'Die Anfrage steht im Konflikt mit dem aktuellen Stand.'
        : 'Die Anfrage konnte nicht verarbeitet werden.'
    const conflict = Object.assign(new Error('Leave overlaps an existing booking'), { status })
    const createLeave = vi.fn().mockRejectedValue(conflict)
    apiMocks.useCreateLeave.mockReturnValue({ mutateAsync: createLeave, isPending: false })
    apiMocks.useCreateEmployeeLeave.mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    const onOpenChange = vi.fn()

    session.role = 'SALES'
    renderSheet({ onOpenChange, initialStartOn: '2026-08-24', initialEndOn: '2026-08-25' })

    fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookLeave }))

    expect(await screen.findByRole('alert')).toHaveTextContent(expectedMessage)
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })

  it('warns that holidays count as leave and links to the setup for admins', () => {
    setupMutations()
    holidayMocks.useWorkshopHolidays.mockReturnValue(holidaysResult([]))

    session.role = 'ADMIN'
    renderSheet()

    expect(screen.getByTestId('leave-holidays-missing')).toHaveTextContent('Für 2026 sind keine Feiertage hinterlegt')
    expect(screen.getByRole('link', { name: deHr.leave.bookingSheet.holidaysSetup })).toHaveAttribute('href', '/settings/hours')
  })

  it('shows the warning without the setup link for roles that cannot manage holidays', () => {
    setupMutations()
    holidayMocks.useWorkshopHolidays.mockReturnValue(holidaysResult([]))

    session.role = 'SALES'
    renderSheet()

    expect(screen.getByTestId('leave-holidays-missing')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: deHr.leave.bookingSheet.holidaysSetup })).not.toBeInTheDocument()
  })

  it('shows no warning when holidays exist for the booking year', () => {
    setupMutations()

    session.role = 'ADMIN'
    renderSheet()

    expect(screen.queryByTestId('leave-holidays-missing')).not.toBeInTheDocument()
  })

  it('shows no warning while holidays are still loading', () => {
    setupMutations()
    holidayMocks.useWorkshopHolidays.mockReturnValue({ isSuccess: false, data: undefined })

    session.role = 'ADMIN'
    renderSheet()

    expect(screen.queryByTestId('leave-holidays-missing')).not.toBeInTheDocument()
  })

  it('sends no holiday request and shows no hint for roles without holiday read access', () => {
    setupMutations()

    session.role = 'TECH'
    renderSheet()

    expect(holidayMocks.useWorkshopHolidays).toHaveBeenCalled()
    for (const call of holidayMocks.useWorkshopHolidays.mock.calls) {
      expect(call[2]).toEqual({ enabled: false })
    }
    expect(screen.queryByTestId('leave-holidays-missing')).not.toBeInTheDocument()
  })

  describe('preview', () => {
    const okPreview = {
      year: 2026,
      workdays: 8,
      minutesCharged: 4320,
      remainingBeforeMinutes: 13500,
      remainingAfterMinutes: 9180,
      bookable: true,
    }

    it('shows workdays and remaining days before and after, and requests it for the selected employee', () => {
      setupMutations()
      apiMocks.useLeavePreview.mockReturnValue({ data: okPreview, isError: false })

      session.role = 'ADMIN'
      renderSheet({ initialEmployeeId: 'employee-2' })

      expect(screen.getByTestId('leave-preview')).toHaveTextContent('8 Arbeitstage · Rest 2026: 25 → 17 Tage')
      expect(apiMocks.useLeavePreview).toHaveBeenLastCalledWith(
        { employeeId: 'employee-2', startOn: '2026-12-21', endOn: '2026-12-31' },
        true,
      )
      expect(screen.getByRole('button', { name: deHr.leave.bookLeave })).toBeEnabled()
    })

    it('previews for the own employee without an employee id for non-managers', () => {
      setupMutations()

      session.role = 'SALES'
      renderSheet()

      expect(apiMocks.useLeavePreview).toHaveBeenLastCalledWith(
        { employeeId: undefined, startOn: '2026-12-21', endOn: '2026-12-31' },
        true,
      )
    })

    it('warns and blocks the booking button when the remaining leave is too small', () => {
      setupMutations()
      apiMocks.useLeavePreview.mockReturnValue({
        data: { ...okPreview, workdays: 2, minutesCharged: 1080, remainingBeforeMinutes: 0, remainingAfterMinutes: -1080, bookable: false },
        isError: false,
      })

      session.role = 'ADMIN'
      renderSheet()

      expect(screen.getByTestId('leave-preview')).toHaveTextContent('Nicht genug Resturlaub')
      expect(screen.getByRole('button', { name: deHr.leave.bookLeave })).toBeDisabled()
    })

    it('says so and blocks the booking button when the range has no workday', () => {
      setupMutations()
      apiMocks.useLeavePreview.mockReturnValue({
        data: { ...okPreview, workdays: 0, minutesCharged: 0, bookable: false },
        isError: false,
      })

      session.role = 'ADMIN'
      renderSheet()

      expect(screen.getByTestId('leave-preview')).toHaveTextContent('Keine Arbeitstage im Zeitraum')
      expect(screen.getByRole('button', { name: deHr.leave.bookLeave })).toBeDisabled()
    })

    it('keeps booking possible and shows a short note when the preview fails', () => {
      setupMutations()
      apiMocks.useLeavePreview.mockReturnValue({ data: undefined, isError: true })

      session.role = 'ADMIN'
      renderSheet()

      expect(screen.getByTestId('leave-preview-error')).toHaveTextContent('Vorschau nicht verfügbar')
      expect(screen.getByRole('button', { name: deHr.leave.bookLeave })).toBeEnabled()
    })

    it.each([
      ['end before start', '2026-12-10', '2026-12-08'],
      ['two calendar years', '2026-12-28', '2027-01-08'],
      ['an unfinished date', '', '2026-12-08'],
    ])('does not request a preview for %s', (_name, startOn, endOn) => {
      setupMutations()

      session.role = 'ADMIN'
      renderSheet({ initialStartOn: startOn, initialEndOn: endOn })

      expect(apiMocks.useLeavePreview).toHaveBeenLastCalledWith(expect.anything(), false)
      expect(screen.queryByTestId('leave-preview')).not.toBeInTheDocument()
    })
  })

  it('shows the booking detail without actions when no cancel action is given', () => {
    setupMutations()
    session.role = 'SALES'
    render(<LeaveBookingSheet open onOpenChange={vi.fn()} employee={employees[0]} employees={employees} booking={foreignBooking} />)

    expect(screen.getByTestId('leave-booking-details')).toHaveTextContent('Grace Hopper')
    expect(screen.queryByRole('button', { name: deHr.leave.cancel })).not.toBeInTheDocument()
  })

  it('cancels a booking of another employee through the registry action after the confirm', () => {
    setupMutations()
    session.role = 'ADMIN'
    const onCancel = vi.fn()
    const action = createHrLeaveCancelAction(i18n.getFixedT('de', 'hr') as TFunction<'hr'>)
    render(
      <>
        <LeaveBookingSheet
          open
          onOpenChange={vi.fn()}
          employee={employees[0]}
          employees={employees}
          booking={foreignBooking}
          cancel={{ action, record: { id: foreignBooking.id, canCancel: true }, context: { onCancel } }}
        />
        <EntityActionConfirmHost />
      </>,
    )

    fireEvent.click(screen.getByRole('button', { name: deHr.leave.cancel }))
    expect(onCancel).not.toHaveBeenCalled()
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent(deHr.leave.cancelConfirmDescription)
    fireEvent.click(within(dialog).getByRole('button', { name: deHr.leave.cancel }))

    expect(onCancel).toHaveBeenCalledWith(foreignBooking.id)
  })

  it.each([
    [409, 'LEAVE_OVERLAP', { startOn: '2026-12-21', endOn: '2026-12-31' }, 'Überschneidet sich mit Urlaub 21.12.2026 – 31.12.2026.'],
    [409, 'LEAVE_INSUFFICIENT_BALANCE', { requestedHours: '9.5', remainingHours: '0' }, 'Zu wenig Resturlaub: 9,5 Std. nötig, 0 Std. frei.'],
    [400, 'LEAVE_SPANS_TWO_YEARS', {}, 'Zeitraum über Jahreswechsel – bitte aufteilen.'],
    [400, 'LEAVE_END_BEFORE_START', {}, 'Ende liegt vor Beginn.'],
    [400, 'LEAVE_NO_WORKDAYS', {}, 'Keine Arbeitstage im Zeitraum.'],
  ] as const)('shows the domain message for %s %s', async (status, code, params, expectedMessage) => {
    const failure = Object.assign(new Error('rejected'), { status, data: { statusCode: status, code, params } })
    apiMocks.useCreateLeave.mockReturnValue({ mutateAsync: vi.fn().mockRejectedValue(failure), isPending: false })
    apiMocks.useCreateEmployeeLeave.mockReturnValue({ mutateAsync: vi.fn(), isPending: false })

    session.role = 'SALES'
    renderSheet({ initialStartOn: '2026-12-28', initialEndOn: '2026-12-29' })

    fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookLeave }))

    expect(await screen.findByRole('alert')).toHaveTextContent(expectedMessage)
  })
})
