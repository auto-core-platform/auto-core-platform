import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import type { LoanerBooking } from '@/api/loaner-vehicles'
import { toLocalDateTimeInput } from './loaner-datetime'
import { LoanerExtendDialog } from './LoanerExtendDialog'

const extend = vi.hoisted(() => vi.fn())

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/loaner-booking-extend', () => ({ useExtendLoanerBooking: () => ({ mutateAsync: extend, isPending: false }) }))
vi.mock('@/api/loaner-vehicles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/loaner-vehicles')>()),
  useLoanerBooking: () => ({ data: undefined }),
}))
vi.mock('@/api/workshop', () => ({ useWorkshopOrder: () => ({ data: undefined }) }))

const DAY = 24 * 60 * 60 * 1000
/** Days from now on a full minute, as a `datetime-local` field keeps it. */
const fromNow = (days: number) => new Date(Math.floor(Date.now() / 60_000) * 60_000 + days * DAY).toISOString()

const booking = {
  id: 'b1',
  plannedFrom: fromNow(-1),
  plannedTo: fromNow(3),
  workshopOrderId: null,
  customer: { firstName: 'Demo', lastName: 'Kunde', companyName: null },
} as unknown as LoanerBooking

const pick = (days: number) =>
  fireEvent.change(screen.getByLabelText('Neues Rückgabedatum'), { target: { value: toLocalDateTimeInput(fromNow(days)) } })

describe('LoanerExtendDialog new return date (AUT-4002)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    render(<LoanerExtendDialog booking={booking} onClose={vi.fn()} />)
  })

  it('names an earlier return and reports it as moved earlier', async () => {
    pick(2)
    fireEvent.click(screen.getByRole('button', { name: 'Vorverlegen' }))
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith('Rückgabetermin vorverlegt'))
  })

  it('does not send a return in the past', () => {
    pick(-0.5)
    fireEvent.click(screen.getByRole('button', { name: 'Vorverlegen' }))
    expect(toast.error).toHaveBeenCalledWith('Das Ende liegt in der Vergangenheit.')
    expect(extend).not.toHaveBeenCalled()
  })

  it('needs the confirmation for an unusually long loan and sends it', async () => {
    pick(30)
    const save = screen.getByRole('button', { name: 'Verlängern' })
    expect(save).toBeDisabled()
    expect(screen.getByText('Lange Leihdauer bestätigen')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Länger als 14 Tage bestätigen' }))
    fireEvent.click(save)
    await vi.waitFor(() => expect(extend).toHaveBeenCalledTimes(1))
    expect(extend.mock.calls[0][0].data).toEqual({ plannedTo: fromNow(30), confirmLongPeriod: true })
  })
})
