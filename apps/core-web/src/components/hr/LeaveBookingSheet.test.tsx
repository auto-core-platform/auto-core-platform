import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { registerGermanUiForTests } from '@/test/german-ui'
import { LeaveBookingSheet } from './LeaveBookingSheet'

registerGermanUiForTests()

const apiMocks = vi.hoisted(() => ({
  useCreateLeave: vi.fn(),
  useCreateEmployeeLeave: vi.fn(),
}))

const holidayMocks = vi.hoisted(() => ({ useWorkshopHolidays: vi.fn() }))

const session = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))

vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(session.role),
}))

vi.mock('@/api/hr', () => ({
  useCreateLeave: apiMocks.useCreateLeave,
  useCreateEmployeeLeave: apiMocks.useCreateEmployeeLeave,
}))

vi.mock('@/api/workshop', () => ({
  useWorkshopHolidays: holidayMocks.useWorkshopHolidays,
}))

function holidaysResult(data: Array<{ id: string }>) {
  return { isSuccess: true, data: { data } }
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
  })

  it('defaults the date range to the tenant-local date', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-23T23:30:00.000Z'))
    setupMutations()

    session.role = 'SALES'
    render(
      <MemoryRouter>
        <LeaveBookingSheet
        open
        onOpenChange={vi.fn()}
        employee={employees[0]}
        employees={employees}
        timezone='Europe/Vienna'
      />
      </MemoryRouter>,
    )

    expect(screen.getByLabelText(deHr.leave.bookingSheet.start)).toHaveValue('2026-08-24')
    expect(screen.getByLabelText(deHr.leave.bookingSheet.end)).toHaveValue('2026-08-24')
  })

  it('submits self leave with the date range and note', async () => {
    const { createLeave } = setupMutations()
    const onOpenChange = vi.fn()

    session.role = 'SALES'
    render(
      <MemoryRouter>
        <LeaveBookingSheet
        open
        onOpenChange={onOpenChange}
        employee={employees[0]}
        employees={employees}
        initialStartOn='2026-08-24'
        initialEndOn='2026-08-25'
      />
      </MemoryRouter>,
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
      <MemoryRouter>
        <LeaveBookingSheet
        open
        onOpenChange={vi.fn()}
        employee={employees[0]}
        employees={employees}
        initialEmployeeId='employee-2'
        initialStartOn='2026-09-01'
        initialEndOn='2026-09-01'
      />
      </MemoryRouter>,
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
      <MemoryRouter>
        <LeaveBookingSheet
        open
        onOpenChange={onOpenChange}
        employee={employees[0]}
        employees={employees}
        initialStartOn='2026-08-24'
        initialEndOn='2026-08-25'
      />
      </MemoryRouter>,
    )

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
})
