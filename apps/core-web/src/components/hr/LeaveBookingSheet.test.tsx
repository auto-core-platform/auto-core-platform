import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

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
}))

const session = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))

vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(session.role),
}))

vi.mock('@/api/hr', () => ({
  useCreateLeave: apiMocks.useCreateLeave,
  useCreateEmployeeLeave: apiMocks.useCreateEmployeeLeave,
}))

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

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('LeaveBookingSheet', () => {
  it('defaults the date range to the tenant-local date', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-23T23:30:00.000Z'))
    setupMutations()

    session.role = 'SALES'
    render(
      <LeaveBookingSheet
        open
        onOpenChange={vi.fn()}
        employee={employees[0]}
        employees={employees}
        timezone='Europe/Vienna'
      />,
    )

    expect(screen.getByLabelText(deHr.leave.bookingSheet.start)).toHaveValue('2026-08-24')
    expect(screen.getByLabelText(deHr.leave.bookingSheet.end)).toHaveValue('2026-08-24')
  })

  it('submits self leave with the date range and note', async () => {
    const { createLeave } = setupMutations()
    const onOpenChange = vi.fn()

    session.role = 'SALES'
    render(
      <LeaveBookingSheet
        open
        onOpenChange={onOpenChange}
        employee={employees[0]}
        employees={employees}
        initialStartOn='2026-08-24'
        initialEndOn='2026-08-25'
      />,
    )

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
    render(
      <LeaveBookingSheet
        open
        onOpenChange={vi.fn()}
        employee={employees[0]}
        employees={employees}
        initialEmployeeId='employee-2'
        initialStartOn='2026-09-01'
        initialEndOn='2026-09-01'
      />,
    )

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
    render(
      <LeaveBookingSheet
        open
        onOpenChange={onOpenChange}
        employee={employees[0]}
        employees={employees}
        initialStartOn='2026-08-24'
        initialEndOn='2026-08-25'
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookLeave }))

    expect(await screen.findByRole('alert')).toHaveTextContent(expectedMessage)
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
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
    render(
      <LeaveBookingSheet
        open
        onOpenChange={vi.fn()}
        employee={employees[0]}
        employees={employees}
        initialStartOn='2026-12-28'
        initialEndOn='2026-12-29'
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: deHr.leave.bookLeave }))

    expect(await screen.findByRole('alert')).toHaveTextContent(expectedMessage)
  })
})
