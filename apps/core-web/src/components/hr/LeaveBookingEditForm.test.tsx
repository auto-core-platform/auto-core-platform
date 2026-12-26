import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TFunction } from 'i18next'

import deHr from '../../../../../locales/de/hr.json'
import type { LeaveRequest } from '@/api/hr'
import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import { i18n } from '@/lib/i18n'
import { LeaveBookingEditForm } from './LeaveBookingEditForm'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  create: vi.fn(),
  cancel: vi.fn(),
  planned: vi.fn(),
  holidays: vi.fn(),
  preview: vi.fn(),
  success: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: { success: mocks.success, error: vi.fn(), warning: vi.fn() } }))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/hr', () => ({
  useLeavePreview: (params: unknown, enabled: boolean) => mocks.preview(params, enabled),
  useUpdateLeave: () => ({ mutateAsync: mocks.update, isPending: false }),
  useCreateEmployeeLeave: () => ({ mutateAsync: mocks.create, isPending: false }),
  useCancelLeave: () => ({ mutateAsync: mocks.cancel, isPending: false }),
}))
vi.mock('@/api/workshop', () => ({ useWorkshopHolidays: () => mocks.holidays() }))
vi.mock('./usePlannerBookings', () => ({ usePlannerBookings: mocks.planned }))

const t = i18n.getFixedT('de', 'hr') as TFunction<'hr'>
const sheet = deHr.leave.bookingSheet

const booking = {
  id: 'leave-9',
  employeeId: 'employee-2',
  startOn: '2026-12-23',
  endOn: '2026-12-28',
  status: 'BOOKED' as const,
  leaveType: 'VACATION' as const,
  minutesCharged: 2400,
  dayPart: 'FULL' as const,
  note: 'Reise',
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
}

const order = {
  orderId: 'o-1',
  orderNumber: 'WO-2026-0049',
  status: 'SCHEDULED',
  occupancyKind: 'BOOKING',
  bayId: 'bay-1',
  mechanicId: 'employee-2',
  mechanicName: 'Lukas Hofer',
  scheduledStartAt: '2026-12-10T07:00:00.000Z',
  scheduledEndAt: '2026-12-10T09:00:00.000Z',
  customer: null,
  vehicle: {},
}

const halfDay = { ...booking, endOn: '2026-12-23', dayPart: 'MORNING' as const, minutesCharged: 255 }

function renderForm(onSaved = vi.fn(), edited: LeaveRequest = booking) {
  render(
    <MemoryRouter>
      <LeaveBookingEditForm booking={edited} employeeName='Lukas Hofer' averageWorkdayMinutes={510} timezone='Europe/Vienna' t={t} onCancel={vi.fn()} onSaved={onSaved} />
    </MemoryRouter>,
  )
  return onSaved
}

const setField = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

beforeEach(() => {
  mocks.update.mockResolvedValue({ ...booking })
  mocks.create.mockResolvedValue({ ...booking, id: 'leave-10' })
  mocks.cancel.mockResolvedValue({})
  mocks.planned.mockReturnValue(null)
  mocks.preview.mockReturnValue({ data: undefined, isError: false })
  mocks.holidays.mockReturnValue({ isSuccess: true, data: { data: [{ id: 'h-1' }] } })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('LeaveBookingEditForm', () => {
  it('moves the end along when the start is set behind it', () => {
    renderForm()
    setField(sheet.start, '2026-12-30')

    const end = screen.getByLabelText(sheet.end) as HTMLInputElement
    expect(end.value).toBe('30.12.2026')
    expect(screen.queryByText(sheet.endBeforeStart)).not.toBeInTheDocument()
  })

  it('blocks saving with the field hint and a visible reason when the end is before the start', async () => {
    renderForm()
    setField(sheet.end, '2026-12-20')

    expect(screen.getByText(sheet.endBeforeStart)).toBeInTheDocument()
    const save = screen.getByRole('button', { name: sheet.save })
    expect(save).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(sheet.saveBlocked)
    expect(save).toHaveAttribute('aria-describedby', screen.getByTestId('disabled-reason').id)
    fireEvent.submit(screen.getByTestId('leave-booking-edit-form'))
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('saves a range within one year with a single update', async () => {
    const onSaved = renderForm()
    setField(sheet.end, '2026-12-31')
    fireEvent.click(screen.getByRole('button', { name: sheet.save }))

    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(mocks.update).toHaveBeenCalledWith({ id: 'leave-9', data: { startOn: '2026-12-23', endOn: '2026-12-31', note: 'Reise', leaveType: 'VACATION', dayPart: 'FULL' } })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('offers "Aufteilen und speichern" over New Year and books the later year as its own booking', async () => {
    const onSaved = renderForm()
    setField(sheet.end, '2027-01-05')

    expect(screen.getByTestId('leave-year-split')).toHaveTextContent('2026 und 2027')
    expect(screen.queryByRole('button', { name: sheet.save })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: sheet.saveAndSplit }))

    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(mocks.update).toHaveBeenCalledWith({ id: 'leave-9', data: { startOn: '2026-12-23', endOn: '2026-12-31', note: 'Reise', leaveType: 'VACATION', dayPart: 'FULL' } })
    expect(mocks.create).toHaveBeenCalledWith({
      employeeId: 'employee-2',
      leaveType: 'VACATION',
      startOn: '2027-01-01',
      endOn: '2027-01-05',
      note: 'Reise',
    })
  })

  it('undoes the split when the later year is rejected and says so', async () => {
    mocks.create.mockRejectedValue(
      Object.assign(new Error('rejected'), { status: 409, data: { statusCode: 409, code: 'LEAVE_INSUFFICIENT_BALANCE', params: { requestedHours: '9.5', remainingHours: '0' } } }),
    )
    const onSaved = renderForm()
    setField(sheet.end, '2027-01-05')
    fireEvent.change(screen.getByLabelText(sheet.note), { target: { value: 'Neue Notiz' } })
    fireEvent.click(screen.getByRole('button', { name: sheet.saveAndSplit }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Zu wenig Resturlaub: 9,5 Std. nötig, 0 Std. frei. Nichts wurde geändert.')
    expect(mocks.update).toHaveBeenNthCalledWith(1, { id: 'leave-9', data: { startOn: '2026-12-23', endOn: '2026-12-31', note: 'Neue Notiz', leaveType: 'VACATION', dayPart: 'FULL' } })
    expect(mocks.update).toHaveBeenLastCalledWith({ id: 'leave-9', data: { startOn: '2026-12-23', endOn: '2026-12-28', note: 'Reise', leaveType: 'VACATION', dayPart: 'FULL' } })
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('warns about planned orders of the employee in the edited range (never blocks)', () => {
    mocks.planned.mockReturnValue([order])
    renderForm()
    setField(sheet.start, '2026-12-10')

    expect(screen.getByTestId('leave-planned-orders')).toHaveTextContent('WO-2026-0049')
    expect(screen.getByRole('button', { name: sheet.save })).toBeEnabled()
  })

  it('shows the missing-holidays hint for a year without holidays', () => {
    mocks.holidays.mockReturnValue({ isSuccess: true, data: { data: [] } })
    renderForm()
    expect(screen.getByText(/keine Feiertage hinterlegt/)).toBeInTheDocument()
  })

  it('AUT-3097: shows the note visibility audience hint under the edit note field', () => {
    renderForm()
    const noteField = screen.getByLabelText(sheet.note)
    expect(noteField).toHaveAccessibleDescription(sheet.noteVisibilityHint)
    expect(screen.getByText(sheet.noteVisibilityHint)).toBeInTheDocument()
  })

  it('AUT-3104: changes vacation to sick leave and confirms person and new range', async () => {
    const onSaved = renderForm()
    setField(sheet.type, 'SICK')
    setField(sheet.end, '2026-12-30')
    expect(screen.getByText(sheet.typeNoDeduction)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: sheet.save }))

    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(mocks.update).toHaveBeenCalledWith({ id: 'leave-9', data: expect.objectContaining({ leaveType: 'SICK', endOn: '2026-12-30' }) })
    expect(mocks.success).toHaveBeenCalledWith('Gespeichert: Lukas Hofer, 23.12.2026–30.12.2026')
  })

  it('AUT-3104: changes the part of the day of a single-day booking', async () => {
    const onSaved = renderForm(vi.fn(), halfDay)
    const dayPart = screen.getByLabelText(deHr.leave.dayPart.label) as HTMLSelectElement
    expect(dayPart.value).toBe('MORNING')
    setField(deHr.leave.dayPart.label, 'AFTERNOON')
    fireEvent.click(screen.getByRole('button', { name: sheet.save }))

    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(mocks.update).toHaveBeenCalledWith({ id: 'leave-9', data: expect.objectContaining({ dayPart: 'AFTERNOON' }) })
  })

  it('AUT-3104: says before saving that extending a half day loses it, and restores it on shrinking', () => {
    renderForm(vi.fn(), halfDay)
    expect(screen.queryByTestId('leave-half-day-lost')).not.toBeInTheDocument()

    setField(sheet.end, '2026-12-24')
    expect(screen.getByTestId('leave-half-day-lost')).toHaveTextContent(sheet.halfDayLost)

    setField(sheet.end, '2026-12-23')
    expect(screen.queryByTestId('leave-half-day-lost')).not.toBeInTheDocument()
    expect((screen.getByLabelText(deHr.leave.dayPart.label) as HTMLSelectElement).value).toBe('MORNING')
  })

  it('AUT-3104: previews days and rest without the edited booking', () => {
    mocks.preview.mockReturnValue({
      isError: false,
      data: {
        workdays: 4,
        minutesCharged: 2040,
        bookable: true,
        parts: [{ year: 2026, workdays: 4, minutesCharged: 2040, remainingBeforeMinutes: 5100, remainingAfterMinutes: 3060, bookable: true, accruedMinutes: null }],
      },
    })
    renderForm()

    expect(screen.getByTestId('leave-preview')).toHaveTextContent('4 Arbeitstage')
    expect(screen.getByTestId('leave-preview')).toHaveTextContent('Rest 2026: 10 → 6 Tage')
    expect(mocks.preview).toHaveBeenLastCalledWith(
      expect.objectContaining({ employeeId: 'employee-2', excludeLeaveId: 'leave-9' }),
      true,
    )
  })

  it('AUT-3104: blocks saving with a reason when the preview says the range is not bookable', () => {
    mocks.preview.mockReturnValue({ isError: false, data: { workdays: 0, minutesCharged: 0, bookable: false, parts: [] } })
    renderForm()

    expect(screen.getByRole('button', { name: sheet.save })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(sheet.blocked.range)
  })
})
