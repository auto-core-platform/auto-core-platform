import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { TFunction } from 'i18next'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { createHrLeaveCancelAction, createHrLeaveEditAction } from '@/features/actions/hr-actions'
import { i18n } from '@/lib/i18n'
import { LeaveMinutesSummary } from './LeaveMinutesSummary'
import { useRemainingLeaveLabel } from './useRemainingLeaveLabel'
import { LeaveBookingSheet } from './LeaveBookingSheet'

registerGermanUiForTests()

const apiMocks = vi.hoisted(() => ({
  useCreateLeave: vi.fn(),
  useCreateEmployeeLeave: vi.fn(),
  useLeavePreview: vi.fn(),
  useUpdateLeave: vi.fn(),
  useCancelLeave: vi.fn(),
  useTeamLeave: vi.fn(),
  useCreateSickInterruption: vi.fn(),
  useUndoSickInterruption: vi.fn(),
}))

const holidayMocks = vi.hoisted(() => ({ useWorkshopHolidays: vi.fn() }))
const plannerMocks = vi.hoisted(() => ({ useLeavePlannedOrderList: vi.fn(), toastWarning: vi.fn(), toastSuccess: vi.fn(), toastError: vi.fn() }))

vi.mock('sonner', () => ({ toast: { warning: plannerMocks.toastWarning, success: plannerMocks.toastSuccess, error: plannerMocks.toastError } }))

const session = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))

vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(session.role),
}))

vi.mock('@/api/hr', () => ({
  useCreateLeave: apiMocks.useCreateLeave,
  useCreateEmployeeLeave: apiMocks.useCreateEmployeeLeave,
  useLeavePreview: apiMocks.useLeavePreview,
  useUpdateLeave: apiMocks.useUpdateLeave,
  useCancelLeave: apiMocks.useCancelLeave,
  useTeamLeave: apiMocks.useTeamLeave,
  useCreateSickInterruption: apiMocks.useCreateSickInterruption,
  useUndoSickInterruption: apiMocks.useUndoSickInterruption,
  useLeavePlannedOrderList: plannerMocks.useLeavePlannedOrderList,
}))

vi.mock('@/api/workshop', () => ({
  useWorkshopHolidays: holidayMocks.useWorkshopHolidays,
}))

function plannedResult(orders: unknown[] | null, isError = false) {
  return { data: orders ? { orders } : undefined, isError }
}

const CANCEL_SUMMARY = {
  employeeName: 'Thomas Brunner',
  startOn: '2026-12-14',
  endOn: '2026-12-18',
  leaveType: 'VACATION' as const,
  minutesCharged: 2400,
  dayPart: 'FULL' as const,
  avgMinutesPerWorkday: 480,
}

function LocationProbe() {
  const location = useLocation()
  return <span data-testid='location'>{location.pathname + location.search}</span>
}

function holidaysResult(data: Array<{ id: string }>) {
  return { isSuccess: true, data: { data } }
}

const foreignBooking = {
  id: 'leave-9',
  employeeId: 'employee-2',
  startOn: '2026-12-21',
  endOn: '2026-12-31',
  status: 'BOOKED' as const,
  leaveType: 'VACATION' as const,
  minutesCharged: 5000,
  dayPart: 'FULL' as const,
  note: 'Reise',
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
}

const employees = [
  { id: 'employee-1', name: 'Ada Lovelace', role: 'SERVICE_ADVISOR' as const, averageWorkdayMinutes: 480 },
  { id: 'employee-2', name: 'Grace Hopper', role: 'MECHANIC' as const, averageWorkdayMinutes: 500 },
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
    // Fixed "today" so literal booking dates below stay valid for the self-booking min date.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-01T08:00:00.000Z') })
    holidayMocks.useWorkshopHolidays.mockReturnValue(holidaysResult([{ id: 'h-1' }]))
    plannerMocks.useLeavePlannedOrderList.mockReturnValue(plannedResult(null))
    apiMocks.useLeavePreview.mockReturnValue({ data: undefined, isError: false })
    apiMocks.useCancelLeave.mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false })
    apiMocks.useTeamLeave.mockReturnValue({ data: [] })
    apiMocks.useCreateSickInterruption.mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    apiMocks.useUndoSickInterruption.mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  })

  describe('booked toast', () => {
    const booked = { ...foreignBooking, id: 'leave-77' }

    it('AUT-1433: a non-vacation booking toasts the type without charged days', async () => {
      const { createEmployeeLeave } = setupMutations()
      createEmployeeLeave.mockResolvedValue({ ...booked, leaveType: 'SICK' })
      session.role = 'ADMIN'
      renderSheet({ initialEmployeeId: 'employee-2' })

      fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitBook }))

      await waitFor(() => expect(plannerMocks.toastSuccess).toHaveBeenCalledTimes(1))
      expect(plannerMocks.toastSuccess.mock.calls[0][0]).toBe('Krankenstand gebucht: Grace Hopper, 21.12.2026–31.12.2026')
    })

    it('confirms with employee, range and days; Anzeigen jumps to the month and Rückgängig cancels', async () => {
      const { createEmployeeLeave } = setupMutations()
      createEmployeeLeave.mockResolvedValue(booked)
      const cancelLeave = vi.fn().mockResolvedValue({})
      apiMocks.useCancelLeave.mockReturnValue({ mutateAsync: cancelLeave, isPending: false })
      const onShowMonth = vi.fn()
      session.role = 'ADMIN'
      renderSheet({ initialEmployeeId: 'employee-2', onShowMonth })

      fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitBook }))

      await waitFor(() => expect(plannerMocks.toastSuccess).toHaveBeenCalledTimes(1))
      const [message, options] = plannerMocks.toastSuccess.mock.calls[0] as [
        string,
        { action: { label: string; onClick: () => void }; cancel: { label: string; onClick: () => void } },
      ]
      expect(message).toBe('Urlaub gebucht: Grace Hopper, 21.12.2026–31.12.2026 (10 Tage)')
      expect(options.action.label).toBe(deHr.leave.bookedToast.show)
      options.action.onClick()
      expect(onShowMonth).toHaveBeenCalledWith('2026-12')
      expect(options.cancel.label).toBe(deHr.leave.bookedToast.undo)
      options.cancel.onClick()
      await waitFor(() => expect(cancelLeave).toHaveBeenCalledWith({ id: 'leave-77' }))
      await waitFor(() => expect(plannerMocks.toastSuccess).toHaveBeenCalledWith(deHr.leave.bookedToast.undone))
    })

    it('AUT-2591: 1022 min at average 462 toast "(2,2 Tage)", same as the preview, list and detail', async () => {
      const { createEmployeeLeave } = setupMutations()
      createEmployeeLeave.mockResolvedValue({ ...booked, minutesCharged: 1022 })
      session.role = 'ADMIN'
      const average462 = { ...employees[1], averageWorkdayMinutes: 462 }
      renderSheet({ employee: average462, employees: [average462], initialEmployeeId: 'employee-2' })

      fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitBook }))

      await waitFor(() => expect(plannerMocks.toastSuccess).toHaveBeenCalledTimes(1))
      expect(plannerMocks.toastSuccess.mock.calls[0][0]).toBe('Urlaub gebucht: Grace Hopper, 21.12.2026–31.12.2026 (2,2 Tage)')
    })

    it('reports a failed undo and offers no month action without onShowMonth', async () => {
      const { createLeave } = setupMutations()
      createLeave.mockResolvedValue({ ...booked, employeeId: 'employee-1' })
      apiMocks.useCancelLeave.mockReturnValue({ mutateAsync: vi.fn().mockRejectedValue(new Error('x')), isPending: false })
      session.role = 'SALES'
      renderSheet()

      fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitOwn }))

      await waitFor(() => expect(plannerMocks.toastSuccess).toHaveBeenCalledTimes(1))
      const options = plannerMocks.toastSuccess.mock.calls[0][1] as {
        action?: unknown
        cancel: { onClick: () => void }
      }
      expect(options.action).toBeUndefined()
      options.cancel.onClick()
      await waitFor(() => expect(plannerMocks.toastError).toHaveBeenCalledTimes(1))
    })

    it('shows no success toast when booking fails', async () => {
      const { createEmployeeLeave } = setupMutations()
      createEmployeeLeave.mockRejectedValue(new Error('boom'))
      session.role = 'ADMIN'
      renderSheet({ initialEmployeeId: 'employee-2' })

      fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitBook }))

      await screen.findByRole('alert')
      expect(plannerMocks.toastSuccess).not.toHaveBeenCalled()
    })
  })

  it('AUT-2396: self-booking shows own texts, no employee field and no "Buchen" button', () => {
    setupMutations()
    session.role = 'TECH'
    renderSheet()

    expect(screen.getByText(deHr.leave.bookingSheet.bookOwnTitle)).toBeInTheDocument()
    expect(screen.getByText(deHr.leave.bookingSheet.bookOwnDescription)).toBeInTheDocument()
    expect(screen.queryByText(deHr.leave.bookingSheet.bookDescription)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(deHr.leave.bookingSheet.employee)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deHr.leave.bookingSheet.submitBook })).not.toBeInTheDocument()
    expect(screen.getByLabelText(deHr.leave.bookingSheet.start)).toHaveFocus()
  })

  it('AUT-2593: office booking: title "Abwesenheit buchen", first field focused, "Buchen" in the footer, not the header', () => {
    setupMutations()
    session.role = 'ADMIN'
    renderSheet()

    expect(screen.getByText('Abwesenheit buchen')).toBeInTheDocument()
    expect(screen.getByText('Abwesenheit für einen Mitarbeiter buchen.')).toBeInTheDocument()
    expect(screen.getByLabelText(deHr.leave.bookingSheet.employee)).toHaveFocus()
    const submit = screen.getByRole('button', { name: deHr.leave.bookingSheet.submitBook })
    const form = document.getElementById('leave-booking-form')!
    expect(form.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('AUT-2396: self-booking with approval is labelled as a request', () => {
    setupMutations()
    session.role = 'SALES'
    renderSheet({ requiresApproval: true })

    expect(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitOwnRequest })).toBeInTheDocument()
  })

  it('defaults the date range to the tenant-local date', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-23T23:30:00.000Z'))
    setupMutations()

    session.role = 'SALES'
    renderSheet({ initialStartOn: undefined, initialEndOn: undefined, timezone: 'Europe/Vienna' })

    expect(screen.getByLabelText(deHr.leave.bookingSheet.start)).toHaveValue('24.08.2026')
    expect(screen.getByLabelText(deHr.leave.bookingSheet.end)).toHaveValue('24.08.2026')
  })

  it('moves the end to the new start when the start is set after the end', () => {
    setupMutations()
    session.role = 'SALES'
    renderSheet({ initialStartOn: '2026-12-08', initialEndOn: '2026-12-08' })

    fireEvent.change(screen.getByLabelText(deHr.leave.bookingSheet.start), { target: { value: '2026-12-10' } })

    expect(screen.getByLabelText(deHr.leave.bookingSheet.end)).toHaveValue('10.12.2026')
  })

  it('keeps a later end when the start moves earlier', () => {
    setupMutations()
    session.role = 'SALES'
    renderSheet({ initialStartOn: '2026-12-08', initialEndOn: '2026-12-15' })

    fireEvent.change(screen.getByLabelText(deHr.leave.bookingSheet.start), { target: { value: '2026-12-10' } })

    expect(screen.getByLabelText(deHr.leave.bookingSheet.end)).toHaveValue('15.12.2026')
  })

  it('blocks submit and flags the end field when the end is before the start', () => {
    const { createLeave } = setupMutations()
    session.role = 'SALES'
    renderSheet({ initialStartOn: '2026-12-10', initialEndOn: '2026-12-10' })

    fireEvent.change(screen.getByLabelText(deHr.leave.bookingSheet.end), { target: { value: '2026-12-08' } })

    expect(screen.getByLabelText(deHr.leave.bookingSheet.end)).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent(deHr.leave.bookingSheet.endBeforeStart)
    const submit = screen.getByRole('button', { name: deHr.leave.bookingSheet.submitOwn })
    expect(submit).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deHr.leave.bookingSheet.endBeforeStart)
    expect(submit).toHaveAttribute('aria-describedby', screen.getByTestId('disabled-reason').id)
    fireEvent.click(submit)
    expect(createLeave).not.toHaveBeenCalled()
  })

  it('sets today as the minimum start for self-booking and clamps a past initial range', () => {
    setupMutations()

    session.role = 'SALES'
    renderSheet({ initialStartOn: '2026-05-20', initialEndOn: '2026-05-21', timezone: 'Europe/Vienna' })

    const start = screen.getByLabelText(deHr.leave.bookingSheet.start)
    expect(start).toHaveValue('01.06.2026')
    expect(screen.getByLabelText(deHr.leave.bookingSheet.end)).toHaveValue('01.06.2026')
  })

  it('lets managers back-date: no minimum and the past range is kept', () => {
    setupMutations()

    session.role = 'ADMIN'
    renderSheet({ initialStartOn: '2026-05-20', initialEndOn: '2026-05-21', timezone: 'Europe/Vienna' })

    const start = screen.getByLabelText(deHr.leave.bookingSheet.start)
    expect(start).toHaveValue('20.05.2026')
  })

  it('announces the split per calendar year only for a range over New Year', () => {
    setupMutations()
    session.role = 'SALES'
    renderSheet({ initialStartOn: '2026-12-28', initialEndOn: '2027-01-08' })

    expect(screen.getByTestId('leave-year-split')).toHaveTextContent('Wird auf 2026 und 2027 aufgeteilt.')

    fireEvent.change(screen.getByLabelText(deHr.leave.bookingSheet.end), { target: { value: '2026-12-31' } })
    expect(screen.queryByTestId('leave-year-split')).not.toBeInTheDocument()
  })

  it('submits self leave with the date range and note', async () => {
    const { createLeave } = setupMutations()
    const onOpenChange = vi.fn()

    session.role = 'SALES'
    renderSheet({ onOpenChange, initialStartOn: '2026-08-24', initialEndOn: '2026-08-25' })

    fireEvent.change(screen.getByLabelText(deHr.leave.bookingSheet.note), { target: { value: 'Summer trip' } })
    fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitOwn }))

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

    fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitBook }))

    await waitFor(() => {
      expect(createEmployeeLeave).toHaveBeenCalledWith({
        employeeId: 'employee-2',
        leaveType: 'VACATION',
        startOn: '2026-09-01',
        endOn: '2026-09-01',
      })
    })
  })

  describe('half day (AUT-1436)', () => {
    it('offers the day part only for a single day and books the morning', async () => {
      const { createEmployeeLeave } = setupMutations()
      session.role = 'ADMIN'
      renderSheet({ initialEmployeeId: 'employee-2', initialStartOn: '2026-12-24', initialEndOn: '2026-12-24' })

      fireEvent.change(screen.getByLabelText(deHr.leave.dayPart.label), { target: { value: 'MORNING' } })
      fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitBook }))

      await waitFor(() => {
        expect(createEmployeeLeave).toHaveBeenCalledWith({
          employeeId: 'employee-2',
          leaveType: 'VACATION',
          startOn: '2026-12-24',
          endOn: '2026-12-24',
          dayPart: 'MORNING',
        })
      })
    })

    it('hides the day part for a range and sends no dayPart', async () => {
      const { createLeave } = setupMutations()
      session.role = 'SALES'
      renderSheet({ initialStartOn: '2026-12-21', initialEndOn: '2026-12-22' })

      expect(screen.queryByLabelText(deHr.leave.dayPart.label)).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitOwn }))

      await waitFor(() => expect(createLeave).toHaveBeenCalledWith({ startOn: '2026-12-21', endOn: '2026-12-22' }))
    })

    it('shows the half day in the booking detail', () => {
      session.role = 'ADMIN'
      renderSheet({ booking: { ...foreignBooking, dayPart: 'AFTERNOON', minutesCharged: 255 } })

      expect(screen.getByTestId('leave-booking-day-part').textContent).toBe(deHr.leave.dayPart.AFTERNOON)
    })
  })

  describe('leave type (AUT-1433)', () => {
    it('books sick leave with the chosen type, hides the balance preview and says it does not reduce leave', async () => {
      session.role = 'ADMIN'
      apiMocks.useLeavePreview.mockClear()
      const { createEmployeeLeave } = setupMutations()
      renderSheet({ initialEmployeeId: 'employee-2', initialStartOn: '2026-09-01', initialEndOn: '2026-09-01' })

      expect(screen.queryByText(deHr.leave.bookingSheet.typeNoDeduction)).toBeNull()
      fireEvent.change(screen.getByLabelText(deHr.leave.bookingSheet.type), { target: { value: 'SICK' } })
      expect(screen.getByText(deHr.leave.bookingSheet.typeNoDeduction)).toBeInTheDocument()
      expect(apiMocks.useLeavePreview).toHaveBeenLastCalledWith(expect.anything(), false)

      fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitBook }))

      await waitFor(() => {
        expect(createEmployeeLeave).toHaveBeenCalledWith({
          employeeId: 'employee-2',
          leaveType: 'SICK',
          startOn: '2026-09-01',
          endOn: '2026-09-01',
        })
      })
    })

    it('offers all six types in German to managers only', () => {
      session.role = 'ADMIN'
      const { unmount } = renderSheet()
      const options = within(screen.getByLabelText(deHr.leave.bookingSheet.type)).getAllByRole('option')
      expect(options.map((option) => option.textContent)).toEqual([
        'Urlaub',
        'Zeitausgleich',
        'Krankenstand',
        'Sonderurlaub',
        'Berufsschule',
        'Sonstiges',
      ])
      unmount()

      session.role = 'SALES'
      renderSheet()
      expect(screen.queryByLabelText(deHr.leave.bookingSheet.type)).toBeNull()
    })

    it('shows a masked sick booking as Abwesend without note or charged days', () => {
      session.role = 'SALES'
      renderSheet({
        booking: {
          id: 'leave-sick',
          employeeId: 'employee-1',
          startOn: '2026-09-01',
          endOn: '2026-09-02',
          status: 'BOOKED',
          leaveType: 'ABSENT',
          minutesCharged: 960,
          dayPart: 'FULL' as const,
          note: null,
          cancelReason: null,
          createdByUserId: null,
          createdAt: '2026-08-01T00:00:00.000Z',
          updatedAt: '2026-08-01T00:00:00.000Z',
        },
      })
      expect(screen.getByTestId('leave-booking-type')).toHaveTextContent('Abwesend')
      expect(screen.queryByText(deHr.leave.bookingSheet.note)).toBeNull()
      expect(screen.queryByText(deHr.leave.bookingSheet.chargedDays)).toBeNull()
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

    fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitOwn }))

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

  it.each([
    ['shows the report-to-office hint without a settings link when the preview misses holidays', 2026],
    ['shows no hint to a mechanic when the preview has holidays', null],
  ])('AUT-4225 %s', (_name, missingHolidayYear) => {
    setupMutations()
    apiMocks.useLeavePreview.mockReturnValue({
      data: { workdays: 1, minutesCharged: 540, bookable: true, parts: [], missingHolidayYear },
      isError: false,
    })

    session.role = 'TECH'
    renderSheet()

    const hint = screen.queryByTestId('leave-holidays-missing')
    if (missingHolidayYear === null) {
      expect(hint).not.toBeInTheDocument()
      return
    }
    expect(hint).toHaveTextContent('Feiertage 2026 fehlen noch, bitte im Büro melden.')
    expect(within(hint!).queryByRole('link')).not.toBeInTheDocument()
  })

  describe('preview', () => {
    const okPart = { year: 2026, workdays: 8, minutesCharged: 4320, remainingBeforeMinutes: 13500, remainingAfterMinutes: 9180, bookable: true }
    const okPreview = { workdays: 8, minutesCharged: 4320, bookable: true, parts: [okPart] }

    it('shows workdays and remaining days before and after, and requests it for the selected employee', () => {
      setupMutations()
      apiMocks.useLeavePreview.mockReturnValue({ data: okPreview, isError: false })

      session.role = 'ADMIN'
      renderSheet({ initialEmployeeId: 'employee-2' })

      expect(screen.getByTestId('leave-preview')).toHaveTextContent('8 Arbeitstage · 72 h 00 min · Rest 2026: 27 → 18,4 Tage')
      expect(apiMocks.useLeavePreview).toHaveBeenLastCalledWith(
        { employeeId: 'employee-2', startOn: '2026-12-21', endOn: '2026-12-31' },
        true,
      )
      expect(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitBook })).toBeEnabled()
    })

    it('divides by the employee model average (462), not by the booked range: 11550 min, 1022 booked -> 25 → 22,8 Tage', () => {
      setupMutations()
      const average462 = { ...employees[1], averageWorkdayMinutes: 462 }
      apiMocks.useLeavePreview.mockReturnValue({
        data: {
          workdays: 2,
          leaveType: 'VACATION' as const,
          minutesCharged: 1022,
          bookable: true,
          parts: [{ ...okPart, workdays: 2, minutesCharged: 1022, remainingBeforeMinutes: 11550, remainingAfterMinutes: 10528 }],
        },
        isError: false,
      })

      session.role = 'ADMIN'
      renderSheet({ employee: average462, employees: [average462], initialEmployeeId: 'employee-2' })

      expect(screen.getByTestId('leave-preview')).toHaveTextContent('2 Arbeitstage · 17 h 02 min · Rest 2026: 25 → 22,8 Tage')
    })

    it('AUT-2591 contract: the same 1022 min at average 462 show 2,2 Tage in preview, toast, list and detail', async () => {
      const { createEmployeeLeave } = setupMutations()
      createEmployeeLeave.mockResolvedValue({ ...foreignBooking, minutesCharged: 1022 })
      apiMocks.useLeavePreview.mockReturnValue({
        data: {
          workdays: 2,
          leaveType: 'VACATION' as const,
          minutesCharged: 1022,
          bookable: true,
          parts: [{ ...okPart, workdays: 2, minutesCharged: 1022, remainingBeforeMinutes: 11550, remainingAfterMinutes: 10528 }],
        },
        isError: false,
      })
      session.role = 'ADMIN'
      const average462 = { ...employees[1], averageWorkdayMinutes: 462 }
      renderSheet({ employee: average462, employees: [average462], initialEmployeeId: 'employee-2' })

      // preview: before 25, after 22,8
      expect(screen.getByTestId('leave-preview')).toHaveTextContent('Rest 2026: 25 → 22,8 Tage')
      fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitBook }))
      await waitFor(() => expect(plannerMocks.toastSuccess).toHaveBeenCalledTimes(1))
      // toast
      expect(plannerMocks.toastSuccess.mock.calls[0][0]).toContain('(2,2 Tage)')
      // list (remaining after booking) and detail (charged minutes) use the same function and divisor
      function Shared() {
        const { label } = useRemainingLeaveLabel(10528, 462, 2026)
        return (
          <>
            <span data-testid='list'>{label}</span>
            <span data-testid='detail'>
              <LeaveMinutesSummary minutes={1022} avgMinutesPerWorkday={462} />
            </span>
          </>
        )
      }
      render(<Shared />)
      expect(screen.getByTestId('list')).toHaveTextContent('≈ 22,8 Tage')
      expect(screen.getByTestId('detail')).toHaveTextContent('2,2 Tage')
    })

    it('AUT-2591: without a work-time model (average 0) the preview days use the 480 fallback', () => {
      setupMutations()
      apiMocks.useLeavePreview.mockReturnValue({
        data: {
          workdays: 2,
          leaveType: 'VACATION' as const,
          minutesCharged: 960,
          bookable: true,
          parts: [{ ...okPart, workdays: 2, minutesCharged: 960, remainingBeforeMinutes: 12000, remainingAfterMinutes: 11040 }],
        },
        isError: false,
      })
      session.role = 'ADMIN'
      const noModel = { ...employees[1], averageWorkdayMinutes: 0 }
      renderSheet({ employee: noModel, employees: [noModel], initialEmployeeId: 'employee-2' })

      expect(screen.getByTestId('leave-preview')).toHaveTextContent('2 Arbeitstage · 16 h 00 min · Rest 2026: 25 → 23 Tage')
    })

    it('requests and shows the preview of a range over New Year with one rest per year', () => {
      setupMutations()
      apiMocks.useLeavePreview.mockReturnValue({
        data: {
          workdays: 8,
          leaveType: 'VACATION' as const,
          minutesCharged: 4320,
          bookable: true,
          parts: [
            { ...okPart, workdays: 2, minutesCharged: 1080, remainingAfterMinutes: 12420 },
            { ...okPart, year: 2027, workdays: 6, minutesCharged: 3240, remainingAfterMinutes: 10260 },
          ],
        },
        isError: false,
      })

      session.role = 'ADMIN'
      renderSheet({ initialStartOn: '2026-12-28', initialEndOn: '2027-01-08' })

      expect(apiMocks.useLeavePreview).toHaveBeenLastCalledWith(expect.objectContaining({ startOn: '2026-12-28', endOn: '2027-01-08' }), true)
      expect(screen.getByTestId('leave-preview')).toHaveTextContent('8 Arbeitstage · 72 h 00 min · Rest 2026: 28,1 → 25,9 Tage · Rest 2027: 28,1 → 21,4 Tage')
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
        data: {
          workdays: 2,
          leaveType: 'VACATION' as const,
          minutesCharged: 1080,
          bookable: false,
          parts: [{ ...okPart, workdays: 2, minutesCharged: 1080, remainingBeforeMinutes: 0, remainingAfterMinutes: -1080, bookable: false }],
        },
        isError: false,
      })

      session.role = 'ADMIN'
      renderSheet()

      expect(screen.getByTestId('leave-preview')).toHaveTextContent('Nicht genug Resturlaub')
      expect(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitBook })).toBeDisabled()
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
      expect(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitBook })).toBeDisabled()
    })

    it('keeps booking possible and shows a short note when the preview fails', () => {
      setupMutations()
      apiMocks.useLeavePreview.mockReturnValue({ data: undefined, isError: true })

      session.role = 'ADMIN'
      renderSheet()

      expect(screen.getByTestId('leave-preview-error')).toHaveTextContent('Vorschau nicht verfügbar')
      expect(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitBook })).toBeEnabled()
    })

    it.each([
      ['an unfinished date', '', '2026-12-08'],
    ])('does not request a preview for %s', (_name, startOn, endOn) => {
      setupMutations()

      session.role = 'ADMIN'
      renderSheet({ initialStartOn: startOn, initialEndOn: endOn })

      expect(apiMocks.useLeavePreview).toHaveBeenLastCalledWith(expect.anything(), false)
      expect(screen.queryByTestId('leave-preview')).not.toBeInTheDocument()
    })

    it('does not request a preview when the end is edited before the start', () => {
      setupMutations()

      session.role = 'ADMIN'
      renderSheet({ initialStartOn: '2026-12-10', initialEndOn: '2026-12-10' })
      fireEvent.change(screen.getByLabelText(deHr.leave.bookingSheet.end), { target: { value: '2026-12-08' } })

      expect(apiMocks.useLeavePreview).toHaveBeenLastCalledWith(expect.anything(), false)
      expect(screen.queryByTestId('leave-preview')).not.toBeInTheDocument()
    })
  })

  it('shows the booking detail without actions when no cancel action is given', () => {
    setupMutations()
    session.role = 'SALES'
    render(
      <MemoryRouter>
        <LeaveBookingSheet open onOpenChange={vi.fn()} employee={employees[0]} employees={employees} booking={foreignBooking} />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('leave-booking-details')).toHaveTextContent('Grace Hopper')
    expect(screen.queryByRole('button', { name: deHr.leave.cancel })).not.toBeInTheDocument()
  })

  it("AUT-3057: shows SALES no charged time on a colleague's absence", () => {
    setupMutations()
    session.role = 'SALES'
    // What the API and the employee list send for a colleague: no minutes, no workday length.
    const colleague = { id: 'employee-2', name: 'Grace Hopper', role: 'MECHANIC' as const, averageWorkdayMinutes: 0 }
    render(
      <MemoryRouter>
        <LeaveBookingSheet open onOpenChange={vi.fn()} employee={employees[0]} employees={[colleague]} booking={{ ...foreignBooking, leaveType: 'ABSENT', minutesCharged: null }} />
      </MemoryRouter>,
    )

    const details = screen.getByTestId('leave-booking-details')
    expect(details).toHaveTextContent('Grace Hopper')
    expect(within(details).queryByText(deHr.leave.bookingSheet.chargedDays)).not.toBeInTheDocument()
    expect(details).not.toHaveTextContent(/Min\.|Tage/)
  })

  it('shows the charged leave of a booking in days with the minutes as tooltip', () => {
    setupMutations()
    session.role = 'SALES'
    render(<MemoryRouter><LeaveBookingSheet open onOpenChange={vi.fn()} employee={employees[0]} employees={employees} booking={foreignBooking} /></MemoryRouter>)

    const details = screen.getByTestId('leave-booking-details')
    expect(within(details).getByText(deHr.leave.bookingSheet.chargedDays)).toBeInTheDocument()
    expect(within(details).getByText('10 Tage')).toHaveAttribute('title', '5000 Min.')
    expect(details).not.toHaveTextContent(/5000(?! Min)/)
  })

  it('shows the cancel reason in the detail of a cancelled booking and nothing without one (AUT-1430)', () => {
    setupMutations()
    session.role = 'SALES'
    const { rerender } = render(
      <MemoryRouter>
        <LeaveBookingSheet
          open
          onOpenChange={vi.fn()}
          employee={employees[0]}
          employees={employees}
          booking={{ ...foreignBooking, status: 'CANCELLED', cancelReason: 'Termin verschoben' }}
        />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('leave-cancel-reason')).toHaveTextContent('Termin verschoben')

    rerender(
      <MemoryRouter>
        <LeaveBookingSheet open onOpenChange={vi.fn()} employee={employees[0]} employees={employees} booking={{ ...foreignBooking, status: 'CANCELLED' }} />
      </MemoryRouter>,
    )
    expect(screen.queryByTestId('leave-cancel-reason')).not.toBeInTheDocument()
  })

  it('shows minutes when the workday of the booking employee is unknown', () => {
    setupMutations()
    session.role = 'ACCOUNTING'
    const unknown = employees.map(({ averageWorkdayMinutes: _ignored, ...rest }) => rest)
    render(<MemoryRouter><LeaveBookingSheet open onOpenChange={vi.fn()} employee={unknown[0]} employees={unknown} booking={foreignBooking} /></MemoryRouter>)

    expect(within(screen.getByTestId('leave-booking-details')).getByText('5000 Min.')).toBeInTheDocument()
  })

  it('cancels a booking of another employee through the registry action after the confirm', () => {
    setupMutations()
    session.role = 'ADMIN'
    const onCancel = vi.fn()
    const action = createHrLeaveCancelAction(i18n.getFixedT('de', 'hr') as TFunction<'hr'>)
    render(
      <MemoryRouter>
        <LeaveBookingSheet
          open
          onOpenChange={vi.fn()}
          employee={employees[0]}
          employees={employees}
          booking={foreignBooking}
          cancel={{ action, record: { id: foreignBooking.id, summary: CANCEL_SUMMARY, canCancel: true, canEdit: true }, context: { onCancel, onEdit: vi.fn() } }}
        />
        <EntityActionConfirmHost />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: deHr.leave.cancel }))
    expect(onCancel).not.toHaveBeenCalled()
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent('Urlaub von Thomas Brunner, 14.12.2026–18.12.2026 (5 Tage) stornieren?')
    fireEvent.click(within(dialog).getByRole('button', { name: deHr.leave.cancel }))

    expect(onCancel).toHaveBeenCalledWith(foreignBooking.id, undefined)
  })

  it.each([
    [409, 'LEAVE_OVERLAP', { startOn: '2026-12-21', endOn: '2026-12-31' }, 'Überschneidet sich mit Urlaub 21.12.2026 – 31.12.2026.'],
    [409, 'LEAVE_INSUFFICIENT_BALANCE', { requestedHours: '9.5', remainingHours: '0' }, 'Zu wenig Resturlaub: 9,5 Std. nötig, 0 Std. frei.'],
    [400, 'LEAVE_SPANS_TWO_YEARS', {}, 'Zeitraum über Jahreswechsel – bitte aufteilen.'],
    [400, 'LEAVE_END_BEFORE_START', {}, 'Ende liegt vor Beginn.'],
    [400, 'LEAVE_NO_WORKDAYS', {}, 'Keine Arbeitstage im Zeitraum.'],
    [400, 'LEAVE_START_IN_PAST', {}, 'Beginn frühestens heute.'],
    [400, 'LEAVE_NO_WORK_SCHEDULE', { date: '2026-12-01' }, 'Kein Arbeitszeitmodell am 01.12.2026 – Modell oder Eintrittsdatum ergänzen.'],
    [400, 'LEAVE_CANCELLED_NOT_EDITABLE', {}, 'Stornierter Urlaub kann nicht bearbeitet werden.'],
    [400, 'LEAVE_BEFORE_HIRE_DATE', { hiredOn: '2027-01-04' }, 'Urlaub kann nicht vor dem Eintrittsdatum (04.01.2027) beginnen.'],
  ] as const)('shows the domain message for %s %s', async (status, code, params, expectedMessage) => {
    const failure = Object.assign(new Error('rejected'), { status, data: { statusCode: status, code, params } })
    apiMocks.useCreateLeave.mockReturnValue({ mutateAsync: vi.fn().mockRejectedValue(failure), isPending: false })
    apiMocks.useCreateEmployeeLeave.mockReturnValue({ mutateAsync: vi.fn(), isPending: false })

    session.role = 'SALES'
    renderSheet({ initialStartOn: '2026-12-28', initialEndOn: '2026-12-29' })

    fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitOwn }))

    expect(await screen.findByRole('alert')).toHaveTextContent(expectedMessage)
  })

  it('leaves the edit form through cancel without saving', () => {
    setupMutations()
    apiMocks.useUpdateLeave.mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    session.role = 'ADMIN'
    const onEditingChange = vi.fn()
    render(
      <MemoryRouter>
        <LeaveBookingSheet
          open
          onOpenChange={vi.fn()}
          employee={employees[0]}
          employees={employees}
          booking={foreignBooking}
          cancel={{
            action: createHrLeaveCancelAction(i18n.getFixedT('de', 'hr') as TFunction<'hr'>),
            record: { id: foreignBooking.id, summary: CANCEL_SUMMARY, canCancel: true, canEdit: true },
            context: { onCancel: vi.fn(), onEdit: vi.fn() },
            edit: {
              action: createHrLeaveEditAction(i18n.getFixedT('de', 'hr') as TFunction<'hr'>),
              record: { id: foreignBooking.id, summary: CANCEL_SUMMARY, canCancel: true, canEdit: true },
              context: { onCancel: vi.fn(), onEdit: vi.fn() },
              editing: true,
              onEditingChange,
            },
          }}
        />
      </MemoryRouter>,
    )

    expect(screen.getByText(deHr.leave.bookingSheet.editDescription)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookingSheet.cancelEdit }))

    expect(onEditingChange).toHaveBeenCalledWith(false)
  })

  describe('planned orders warning', () => {
    const lukasOrder = {
      orderId: 'o-1',
      orderNumber: 'WO-2026-0001',
      siteName: 'Wien',
      otherSite: false,
      scheduledStartAt: '2026-12-07T06:00:00.000Z',
      scheduledEndAt: '2026-12-07T08:00:00.000Z',
    }

    function renderBooking(role: FixtureRole) {
      session.role = role
      return render(
        <MemoryRouter>
          <LeaveBookingSheet
            open
            onOpenChange={vi.fn()}
            employee={employees[1]}
            employees={employees}
            initialEmployeeId='employee-2'
            initialStartOn='2026-12-07'
            initialEndOn='2026-12-08'
            timezone='Europe/Vienna'
          />
          <LocationProbe />
        </MemoryRouter>,
      )
    }

    it('toasts all affected orders after booking and the action opens the planner on the first day', async () => {
      const { createEmployeeLeave } = setupMutations()
      plannerMocks.useLeavePlannedOrderList.mockReturnValue(
        plannedResult([
          lukasOrder,
          { ...lukasOrder, orderId: 'o-2', orderNumber: 'WO-2026-0002', scheduledStartAt: '2026-12-08T06:00:00.000Z', scheduledEndAt: null },
        ]),
      )
      renderBooking('ADMIN')

      fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitBook }))

      await waitFor(() =>
        expect(createEmployeeLeave).toHaveBeenCalledWith({ employeeId: 'employee-2', leaveType: 'VACATION', startOn: '2026-12-07', endOn: '2026-12-08' }),
      )
      await waitFor(() => expect(plannerMocks.toastWarning).toHaveBeenCalledTimes(1))
      const [message, options] = plannerMocks.toastWarning.mock.calls[0] as [string, { action: { label: string; onClick: () => void } }]
      expect(message).toBe('Gebucht. 2 geplante Aufträge betroffen (WO-2026-0001, WO-2026-0002).')
      expect(options.action.label).toBe(deHr.leave.bookingSheet.plannedOrders.replan)
      options.action.onClick()
      await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/workshop/planner?date=2026-12-07'))
    })

    it('AUT-3105: shows an earlier start with its end date and another site by name without a planner link', () => {
      setupMutations()
      plannerMocks.useLeavePlannedOrderList.mockReturnValue(
        plannedResult([
          { ...lukasOrder, scheduledStartAt: '2026-12-03T06:00:00.000Z' },
          { ...lukasOrder, orderId: 'o-2', orderNumber: 'WO-2026-0002', siteName: 'Graz', otherSite: true },
        ]),
      )
      renderBooking('ADMIN')

      const items = within(screen.getByTestId('leave-planned-orders')).getAllByRole('listitem')
      expect(items[0]).toHaveTextContent('WO-2026-0001, 03.12.2026 07:00 · bis 07.12.2026')
      expect(within(items[0]).getByRole('link')).toHaveAttribute('href', '/workshop/planner?date=2026-12-03')
      expect(items[1]).toHaveTextContent('WO-2026-0002, 07.12.2026 07:00 · Graz')
      expect(within(items[1]).queryByRole('link')).not.toBeInTheDocument()
      expect(plannerMocks.useLeavePlannedOrderList).toHaveBeenLastCalledWith(
        { employeeId: 'employee-2', startOn: '2026-12-07', endOn: '2026-12-08' },
        true,
      )
    })

    it('AUT-3105: a mechanic sees the own orders without a planner link and is told after booking', async () => {
      const { createLeave } = setupMutations()
      plannerMocks.useLeavePlannedOrderList.mockReturnValue(plannedResult([lukasOrder]))
      renderBooking('TECH')

      expect(plannerMocks.useLeavePlannedOrderList).toHaveBeenLastCalledWith(
        { employeeId: undefined, startOn: '2026-12-07', endOn: '2026-12-08' },
        true,
      )
      const hint = screen.getByTestId('leave-planned-orders')
      expect(hint).toHaveTextContent('Grace Hopper: 1 geplanter Auftrag im Zeitraum')
      expect(within(hint).queryByRole('link')).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitOwn }))
      await waitFor(() => expect(createLeave).toHaveBeenCalled())
      await waitFor(() => expect(plannerMocks.toastWarning).toHaveBeenCalledWith('1 geplanter Auftrag betroffen (WO-2026-0001).', undefined))
    })

    it('AUT-3105: says when the planned orders could not be checked', () => {
      setupMutations()
      plannerMocks.useLeavePlannedOrderList.mockReturnValue(plannedResult(null, true))
      renderBooking('ADMIN')

      expect(screen.getByTestId('leave-planned-orders-error')).toHaveTextContent(deHr.leave.bookingSheet.plannedOrders.unavailable)
    })

    it('shows no warning and no toast without planned orders', async () => {
      const { createEmployeeLeave } = setupMutations()
      plannerMocks.useLeavePlannedOrderList.mockReturnValue(plannedResult([]))

      session.role = 'ADMIN'
      renderSheet()
      expect(screen.queryByTestId('leave-planned-orders')).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitBook }))
      await waitFor(() => expect(createEmployeeLeave).toHaveBeenCalledWith(expect.objectContaining({ employeeId: employees[0].id })))
      expect(plannerMocks.toastWarning).not.toHaveBeenCalled()
    })
  })

  describe('AUT-3088 sick during booked vacation', () => {
    const vacation = { ...foreignBooking, startOn: '2026-12-28', endOn: '2026-12-31' }
    const result = {
      sickLeave: { ...vacation, id: 'sick-1', leaveType: 'SICK', startOn: '2026-12-29', endOn: '2026-12-30' },
      creditedMinutes: 1000,
      undo: { sickLeaveIds: ['sick-1'], replacedLeaveIds: ['leave-9'], createdLeaveIds: ['part-1', 'part-2'] },
    }

    function openSickDialog(startOn = '2026-12-29', endOn = '2026-12-30', leave: unknown[] = [vacation]) {
      const mutations = setupMutations()
      const interrupt = vi.fn().mockResolvedValue(result)
      const undo = vi.fn().mockResolvedValue(undefined)
      session.role = 'ADMIN'
      apiMocks.useTeamLeave.mockReturnValue({ data: leave })
      apiMocks.useCreateSickInterruption.mockReturnValue({ mutateAsync: interrupt, isPending: false })
      apiMocks.useUndoSickInterruption.mockReturnValue({ mutateAsync: undo, isPending: false })
      apiMocks.useLeavePreview.mockImplementation((_params: unknown, enabled: boolean) => ({
        data: enabled ? { workdays: 2, minutesCharged: 1000, bookable: true, parts: [] } : undefined,
        isError: false,
      }))
      renderSheet({ initialEmployeeId: 'employee-2', initialStartOn: startOn, initialEndOn: endOn })
      fireEvent.change(screen.getByLabelText(deHr.leave.bookingSheet.type), { target: { value: 'SICK' } })
      return { ...mutations, interrupt, undo }
    }

    const credit = () => screen.getByRole('checkbox', { name: '2 Urlaubstage gutschreiben' })
    const submit = () => fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookingSheet.submitBook }))

    it('books a two-day sickness without credit by default and says the vacation stays charged', async () => {
      const { interrupt, createEmployeeLeave } = openSickDialog()

      expect(screen.getByText(deHr.leave.sick.title)).toBeInTheDocument()
      expect(credit()).not.toBeChecked()
      expect(screen.getByText(deHr.leave.sick.notCredited)).toBeInTheDocument()
      submit()

      await waitFor(() =>
        expect(interrupt).toHaveBeenCalledWith({ employeeId: 'employee-2', startOn: '2026-12-29', endOn: '2026-12-30', creditVacation: false }),
      )
      expect(createEmployeeLeave).not.toHaveBeenCalled()
    })

    it('presets the credit for more than three calendar days', () => {
      openSickDialog('2026-12-28', '2026-12-31')

      expect(credit()).toBeChecked()
    })

    it('lets the office tick the credit, confirms the days given back and undoes it', async () => {
      const { interrupt, undo } = openSickDialog()

      fireEvent.click(credit())
      submit()

      await waitFor(() => expect(plannerMocks.toastSuccess).toHaveBeenCalledTimes(1))
      expect(interrupt).toHaveBeenCalledWith(expect.objectContaining({ creditVacation: true }))
      const [message, options] = plannerMocks.toastSuccess.mock.calls[0] as [string, { cancel: { onClick: () => void } }]
      expect(message).toBe('Krankenstand gebucht: Grace Hopper, 29.12.2026–30.12.2026 (2 Urlaubstage gutgeschrieben)')

      options.cancel.onClick()
      await waitFor(() => expect(undo).toHaveBeenCalledWith(result.undo))
    })

    it('shows the server message and keeps the dialog open when the booking fails', async () => {
      const { interrupt } = openSickDialog()
      interrupt.mockRejectedValue(new Error('boom'))

      submit()

      expect(await screen.findByText(deHr.leave.bookingSheet.createFailed)).toBeInTheDocument()
      expect(screen.getByTestId('sick-interruption')).toBeInTheDocument()
      expect(plannerMocks.toastSuccess).not.toHaveBeenCalled()
    })

    it('offers nothing without booked vacation in the period: the normal booking is used', async () => {
      const { interrupt, createEmployeeLeave } = openSickDialog('2026-12-29', '2026-12-30', [])
      createEmployeeLeave.mockResolvedValue({ ...vacation, leaveType: 'SICK' })

      expect(screen.queryByTestId('sick-interruption')).not.toBeInTheDocument()
      submit()

      await waitFor(() => expect(createEmployeeLeave).toHaveBeenCalled())
      expect(interrupt).not.toHaveBeenCalled()
    })
  })

  it('AUT-3097: shows the note visibility audience hint under the note field', () => {
    setupMutations()
    session.role = 'SALES'
    renderSheet()

    const noteField = screen.getByLabelText(deHr.leave.bookingSheet.note)
    expect(noteField).toHaveAccessibleDescription(deHr.leave.bookingSheet.noteVisibilityHint)
    expect(screen.getByText(deHr.leave.bookingSheet.noteVisibilityHint)).toBeInTheDocument()
  })
})
