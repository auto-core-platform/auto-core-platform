import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import { formatLocalDateInZone } from '@/lib/format'
import { registerGermanUiForTests } from '@/test/german-ui'
import { findSmallTouchTargets } from '@/test/touch-targets'
import MechanicLeavePage from './MechanicLeavePage'

registerGermanUiForTests()

const TIMEZONE = 'Europe/Vienna'

const apiMocks = vi.hoisted(() => ({
  useHrMe: vi.fn(),
  useMyLeave: vi.fn(),
  useCancelLeave: vi.fn(),
  cancel: vi.fn(),
}))

vi.mock('@/api/hr', () => ({
  useHrMe: apiMocks.useHrMe,
  useMyLeave: apiMocks.useMyLeave,
  useCancelLeave: apiMocks.useCancelLeave,
}))
vi.mock('@/components/hr/LeaveBookingSheet', () => ({
  LeaveBookingSheet: ({ open, employee }: { open: boolean; employee: { averageWorkdayMinutes?: number } }) => (
    <div data-testid='leave-booking-sheet' data-open={String(open)} data-average={String(employee.averageWorkdayMinutes)} />
  ),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

function tenantDay(offsetDays: number): string {
  const date = new Date()
  date.setDate(date.getDate() + offsetDays)
  return formatLocalDateInZone(date, TIMEZONE)
}

function booking(id: string, startOn: string, status: 'BOOKED' | 'REQUESTED' | 'CANCELLED' = 'BOOKED', leaveType = 'VACATION') {
  return { id, employeeId: 'emp-1', startOn, endOn: startOn, status, leaveType, minutesCharged: 480, note: null }
}

function query<T>(data: T | undefined, overrides: Record<string, unknown> = {}) {
  return { data, isLoading: false, error: null, refetch: vi.fn(), ...overrides }
}

const CURRENT_YEAR = Number(tenantDay(0).slice(0, 4))

/** Like the backend: each year only returns the bookings that start in that year. */
function mockLeaveByYear({ current, next }: { current: ReturnType<typeof booking>[]; next: ReturnType<typeof booking>[] }) {
  apiMocks.useMyLeave.mockImplementation((year: number) =>
    query({ year, remainingMinutes: 12000, bookings: year === CURRENT_YEAR ? current : year === CURRENT_YEAR + 1 ? next : [] }),
  )
}

function renderPage() {
  return render(
    <MemoryRouter>
      <MechanicLeavePage />
    </MemoryRouter>,
  )
}

describe('MechanicLeavePage', () => {
  beforeEach(() => {
    apiMocks.useHrMe.mockReturnValue(
      query({ employee: { id: 'emp-1', name: 'Lukas Hofer', role: 'MECHANIC' }, remainingLeaveMinutes: 12000, averageWorkdayMinutes: 480, timezone: TIMEZONE }),
    )
    mockLeaveByYear({
      current: [booking('past', tenantDay(-10)), booking('future', tenantDay(10)), booking('gone', tenantDay(20), 'CANCELLED')],
      next: [],
    })
    apiMocks.useCancelLeave.mockReturnValue({ mutate: apiMocks.cancel, isPending: false })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('shows the remaining leave in days and the own bookings with 44px targets', async () => {
    renderPage()
    expect(await screen.findByText('Mein Urlaub')).toBeTruthy()
    expect(screen.getAllByText(/Rest \d{4}: ≈ 25 Tage/)).toHaveLength(2)
    expect(screen.getByTestId(`mechanic-leave-balance-${CURRENT_YEAR}`).textContent).toContain(String(CURRENT_YEAR))
    expect(screen.getByTestId(`mechanic-leave-balance-${CURRENT_YEAR + 1}`).textContent).toContain(String(CURRENT_YEAR + 1))
    expect(screen.getAllByTestId('mechanic-leave-booking')).toHaveLength(3)
    expect(findSmallTouchTargets(document.body)).toEqual([])
  })

  it('AUT-2391: converts the remaining minutes with the own 510-minute workday, like the office view', async () => {
    apiMocks.useHrMe.mockReturnValue(
      query({ employee: { id: 'emp-1', name: 'Lukas Hofer', role: 'MECHANIC' }, remainingLeaveMinutes: 9960, averageWorkdayMinutes: 510, timezone: TIMEZONE }),
    )
    apiMocks.useMyLeave.mockImplementation((year: number) => query({ year, remainingMinutes: year === CURRENT_YEAR ? 9960 : 12000, bookings: [] }))
    renderPage()
    expect(await screen.findByText(`Rest ${CURRENT_YEAR}: ≈ 19,5 Tage`)).toBeVisible()
    expect(screen.getByText(`Rest ${CURRENT_YEAR + 1}: ≈ 23,5 Tage`)).toBeVisible()
  })

  it('AUT-2391: shows minutes instead of estimated days while the own workday is unknown', async () => {
    apiMocks.useHrMe.mockReturnValue(
      query({ employee: { id: 'emp-1', name: 'Lukas Hofer', role: 'MECHANIC' }, remainingLeaveMinutes: 9960, averageWorkdayMinutes: 0, timezone: TIMEZONE }),
    )
    renderPage()
    expect(await screen.findAllByText(/Rest \d{4}: 12000 Min/)).toHaveLength(2)
    expect(screen.queryByText(/Tage/)).toBeNull()
  })

  it('opens the booking sheet from the book button', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Urlaub eintragen' }))
    expect(screen.getByTestId('leave-booking-sheet').getAttribute('data-open')).toBe('true')
  })

  it('hands the own workday length to the sheet so the booked toast shows days', async () => {
    renderPage()
    await screen.findByText('Mein Urlaub')
    expect(screen.getByTestId('leave-booking-sheet').getAttribute('data-average')).toBe('480')
  })

  it('offers cancel only for future booked leave and cancels after confirmation', async () => {
    apiMocks.cancel.mockImplementation((_id: string, options: { onSuccess: () => void }) => options.onSuccess())
    renderPage()
    const cancelButtons = await screen.findAllByRole('button', { name: 'Stornieren' })
    expect(cancelButtons).toHaveLength(1)
    fireEvent.click(cancelButtons[0]!)
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(/Urlaub von Lukas Hofer, .+–.+ \(.+\) stornieren\? Die Tage werden dem Resturlaub gutgeschrieben\./)
    expect(dialog.textContent).not.toContain('{{')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stornieren' }))
    await waitFor(() => expect(apiMocks.cancel).toHaveBeenCalledWith({ id: 'future' }, expect.any(Object)))
    expect(toast.success).toHaveBeenCalledWith('Urlaub storniert')
  })

  it('AUT-3084: offers cancel for future requested leave and cancels after confirmation', async () => {
    apiMocks.cancel.mockImplementation((_id: string, options: { onSuccess: () => void }) => options.onSuccess())
    mockLeaveByYear({ current: [booking('req-1', tenantDay(10), 'REQUESTED')], next: [] })
    renderPage()
    expect(await screen.findByText('Angefragt')).toBeVisible()
    const cancelButton = screen.getByRole('button', { name: 'Stornieren' })
    expect(findSmallTouchTargets(document.body)).toEqual([])
    fireEvent.click(cancelButton)
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stornieren' }))
    await waitFor(() => expect(apiMocks.cancel).toHaveBeenCalledWith({ id: 'req-1' }, expect.any(Object)))
    expect(toast.success).toHaveBeenCalledWith('Urlaub storniert')
  })

  it('AUT-1433: cancelling a manager-booked Krankenstand names the type and promises no credit', async () => {
    mockLeaveByYear({ current: [booking('sick', tenantDay(5), 'BOOKED', 'SICK')], next: [] })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Stornieren' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('Abwesenheit stornieren')
    expect(dialog).toHaveTextContent(/Krankenstand von Lukas Hofer, .+–.+ stornieren\?/)
    expect(dialog.textContent).not.toContain('gutgeschrieben')
  })

  it('lists and cancels leave booked for next year', async () => {
    apiMocks.cancel.mockImplementation((_id: string, options: { onSuccess: () => void }) => options.onSuccess())
    mockLeaveByYear({ current: [], next: [booking('next-year', `${CURRENT_YEAR + 1}-03-02`)] })
    renderPage()
    expect(await screen.findAllByTestId('mechanic-leave-booking')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Stornieren' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Stornieren' }))
    await waitFor(() => expect(apiMocks.cancel).toHaveBeenCalledWith({ id: 'next-year' }, expect.any(Object)))
  })

  it('shows the empty state without bookings', async () => {
    mockLeaveByYear({ current: [], next: [] })
    renderPage()
    expect((await screen.findByText('Noch keine Buchungen.')).textContent).toBe('Noch keine Buchungen.')
    expect(screen.queryAllByTestId('mechanic-leave-booking')).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'Stornieren' })).toBeNull()
  })

  it('shows an error with retry when the balance cannot be loaded', async () => {
    const refetch = vi.fn()
    const nextRefetch = vi.fn()
    const meRefetch = vi.fn()
    apiMocks.useHrMe.mockReturnValue(
      query({ employee: { id: 'emp-1', name: 'Lukas Hofer', role: 'MECHANIC' }, remainingLeaveMinutes: 12000, timezone: TIMEZONE }, { refetch: meRefetch }),
    )
    apiMocks.useMyLeave.mockImplementation((year: number) =>
      query(undefined, { error: new Error('boom'), refetch: year === CURRENT_YEAR ? refetch : nextRefetch }),
    )
    renderPage()
    expect(await screen.findByText('Urlaub konnte nicht geladen werden')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(nextRefetch).toHaveBeenCalledTimes(1)
    expect(meRefetch).toHaveBeenCalledTimes(1)
  })
})
