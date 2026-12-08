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
  LeaveBookingSheet: ({ open }: { open: boolean }) => <div data-testid='leave-booking-sheet' data-open={String(open)} />,
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

function tenantDay(offsetDays: number): string {
  const date = new Date()
  date.setDate(date.getDate() + offsetDays)
  return formatLocalDateInZone(date, TIMEZONE)
}

function booking(id: string, startOn: string, status: 'BOOKED' | 'CANCELLED' = 'BOOKED') {
  return { id, employeeId: 'emp-1', startOn, endOn: startOn, status, minutesCharged: 480, note: null }
}

function query<T>(data: T | undefined, overrides: Record<string, unknown> = {}) {
  return { data, isLoading: false, error: null, refetch: vi.fn(), ...overrides }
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
      query({ employee: { id: 'emp-1', name: 'Lukas Hofer', role: 'MECHANIC' }, remainingLeaveMinutes: 12000, timezone: TIMEZONE }),
    )
    apiMocks.useMyLeave.mockReturnValue(
      query({
        year: 2030,
        remainingMinutes: 12000,
        bookings: [booking('past', tenantDay(-10)), booking('future', tenantDay(10)), booking('gone', tenantDay(20), 'CANCELLED')],
      }),
    )
    apiMocks.useCancelLeave.mockReturnValue({ mutate: apiMocks.cancel, isPending: false })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('shows the remaining leave in days and the own bookings with 44px targets', async () => {
    renderPage()
    expect(await screen.findByText('Mein Urlaub')).toBeTruthy()
    expect(screen.getByText(/Rest: ≈ 25 Tage/)).toBeTruthy()
    expect(screen.getAllByTestId('mechanic-leave-booking')).toHaveLength(3)
    expect(findSmallTouchTargets(document.body)).toEqual([])
  })

  it('opens the booking sheet from the book button', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Urlaub eintragen' }))
    expect(screen.getByTestId('leave-booking-sheet').getAttribute('data-open')).toBe('true')
  })

  it('offers cancel only for future booked leave and cancels after confirmation', async () => {
    apiMocks.cancel.mockImplementation((_id: string, options: { onSuccess: () => void }) => options.onSuccess())
    renderPage()
    const cancelButtons = await screen.findAllByRole('button', { name: 'Stornieren' })
    expect(cancelButtons).toHaveLength(1)
    fireEvent.click(cancelButtons[0]!)
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stornieren' }))
    await waitFor(() => expect(apiMocks.cancel).toHaveBeenCalledWith('future', expect.any(Object)))
    expect(toast.success).toHaveBeenCalledWith('Urlaub storniert')
  })

  it('shows the empty state without bookings', async () => {
    apiMocks.useMyLeave.mockReturnValue(query({ year: 2030, remainingMinutes: 12000, bookings: [] }))
    renderPage()
    expect((await screen.findByText('Noch keine Buchungen.')).textContent).toBe('Noch keine Buchungen.')
    expect(screen.queryAllByTestId('mechanic-leave-booking')).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'Stornieren' })).toBeNull()
  })

  it('shows an error with retry when the balance cannot be loaded', async () => {
    const refetch = vi.fn()
    apiMocks.useMyLeave.mockReturnValue(query(undefined, { error: new Error('boom'), refetch }))
    renderPage()
    expect(await screen.findByText('Urlaub konnte nicht geladen werden')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(refetch).toHaveBeenCalled()
  })
})
