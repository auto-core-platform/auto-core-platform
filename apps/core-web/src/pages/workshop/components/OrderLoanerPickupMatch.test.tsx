import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { WorkshopOrder } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { OrderLoanerActions } from './OrderLoanerActions'

const mutateAsync = vi.fn()
let bookings: { data?: { data: unknown[] }; isError: boolean } = { data: { data: [] }, isError: false }
let role: 'SALES' | 'TECH' = 'SALES'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role) }))
vi.mock('@/api/loaner-booking-extend', () => ({ useExtendLoanerBooking: () => ({ mutateAsync, isPending: false }) }))
vi.mock('@/api/loaner-vehicles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/loaner-vehicles')>()),
  useLoanerBookings: () => bookings,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

registerGermanUiForTests()

// Relative to now: the notice only shows for a pickup that lies ahead.
const DAY_MS = 24 * 60 * 60 * 1000
const inDays = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString()
const LOANER_END = inDays(1)
const PICKUP = inDays(4)

const loanerBooking = {
  id: 'lb1',
  status: 'HANDED_OVER',
  plannedFrom: inDays(-1),
  plannedTo: LOANER_END,
  loanerVehicleId: 'lv1',
  displayName: 'Polo Ersatz',
} as WorkshopOrder['loanerBooking']

const order = (patch: Record<string, unknown> = {}) =>
  ({
    id: 'o1',
    status: 'IN_PROGRESS',
    customer_id: 'c1',
    scheduledEndAt: LOANER_END,
    pickup_promised_at: PICKUP,
    loanerBooking,
    ...patch,
  }) as unknown as WorkshopOrder

const view = (value: WorkshopOrder) => (
  <MemoryRouter>
    <OrderLoanerActions order={value} customerName='Alex Example' />
  </MemoryRouter>
)

const notice = () => screen.queryByTestId('order-loaner-pickup-notice')
const extendTo = () => screen.getByRole('button', { name: /^Bis .+ verlängern$/ })

describe('loaner and promised pickup', () => {
  beforeEach(() => {
    mutateAsync.mockReset().mockResolvedValue({})
    bookings = { data: { data: [] }, isError: false }
    role = 'SALES'
  })
  afterEach(() => cleanup())

  it('asks when the promised pickup moves past the loaner and extends it with one click', async () => {
    const { rerender } = renderWithQueryClient(view(order({ pickup_promised_at: LOANER_END })))
    expect(notice()).toBeNull()

    rerender(view(order()))

    expect(await screen.findByRole('heading', { name: /^Ersatzwagen auch bis .+ verlängern\?$/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Verlängern' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(mutateAsync).toHaveBeenCalledWith({ id: 'lb1', data: { plannedTo: PICKUP } })
  })

  // AUT-4002: a pickup that makes the loan longer than 14 days needs a confirmation.
  it('extends to a far pickup only after the long loan is confirmed', async () => {
    const far = inDays(30)
    const { rerender } = renderWithQueryClient(view(order({ pickup_promised_at: LOANER_END })))
    rerender(view(order({ pickup_promised_at: far })))

    const save = await screen.findByRole('button', { name: 'Verlängern' })
    expect(save).toBeDisabled()
    expect(save).toHaveAccessibleDescription('Lange Leihdauer bestätigen')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Länger als 14 Tage bestätigen' }))
    fireEvent.click(save)

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'lb1', data: { plannedTo: far, confirmLongPeriod: true } }))
  })

  it('asks when the appointment moves without a promised pickup', async () => {
    const { rerender } = renderWithQueryClient(view(order({ pickup_promised_at: null })))
    rerender(view(order({ pickup_promised_at: null, scheduledEndAt: PICKUP })))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('shows no hint when the loaner reaches the promised pickup, although the appointment ends on a later day', () => {
    renderWithQueryClient(view(order({ pickup_promised_at: LOANER_END, scheduledEndAt: inDays(3) })))
    expect(notice()).toBeNull()
  })

  it('offers the promised day, not the later end of the appointment', async () => {
    const later = { scheduledEndAt: inDays(6) }
    const { rerender } = renderWithQueryClient(view(order({ ...later, pickup_promised_at: LOANER_END })))
    rerender(view(order(later)))

    fireEvent.click(await screen.findByRole('button', { name: 'Verlängern' }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'lb1', data: { plannedTo: PICKUP } }))
  })

  it('keeps the promise when only the appointment end moves past it', () => {
    const { rerender } = renderWithQueryClient(view(order({ pickup_promised_at: LOANER_END })))
    rerender(view(order({ pickup_promised_at: LOANER_END, scheduledEndAt: PICKUP })))
    expect(notice()).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('offers the appointment end when the whole appointment moves past the promise', async () => {
    const { rerender } = renderWithQueryClient(view(order({ pickup_promised_at: LOANER_END })))
    rerender(view(order({ pickup_promised_at: LOANER_END, scheduledStartAt: inDays(3), scheduledEndAt: PICKUP })))

    fireEvent.click(await screen.findByRole('button', { name: 'Verlängern' }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'lb1', data: { plannedTo: PICKUP } }))
  })

  it('keeps the hint after "Nicht ändern" and offers the dialog again from it', async () => {
    renderWithQueryClient(view(order()))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('Ersatzwagen endet vor der Abholung')).toBeInTheDocument()

    fireEvent.click(extendTo())
    fireEvent.click(await screen.findByRole('button', { name: 'Nicht ändern' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(notice()).toBeInTheDocument()
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('names the follow-up reservation before saving and does not extend into it', async () => {
    bookings = {
      isError: false,
      data: {
        data: [
          {
            id: 'lb2',
            loanerVehicleId: 'lv1',
            status: 'RESERVED',
            plannedFrom: inDays(2),
            plannedTo: inDays(3),
            customer: { firstName: 'Erika', lastName: 'Folge' },
          },
        ],
      },
    }
    renderWithQueryClient(view(order()))
    fireEvent.click(extendTo())

    expect((await screen.findByRole('alert')).textContent).toContain('Folge')
    expect(screen.getByRole('link', { name: 'Reservierung ansehen' })).toHaveAttribute('href', '/workshop/loaner-vehicles?vehicle=lv1')
    expect(screen.getByRole('button', { name: 'Verlängern' })).toBeDisabled()
    expect(screen.getByText('Wagen danach vergeben')).toBeInTheDocument()
  })

  it('cannot extend while the bookings cannot be read', async () => {
    bookings = { isError: true }
    renderWithQueryClient(view(order()))
    fireEvent.click(extendTo())
    expect(await screen.findByText('Buchungen nicht geladen')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Verlängern' })).toBeDisabled()
  })

  it('names the booking when the server refuses the extension', async () => {
    mutateAsync.mockRejectedValue(
      Object.assign(new Error('overlap'), {
        data: { conflict: { customerLabel: 'Erika Folge', plannedFrom: inDays(2), plannedTo: inDays(3) } },
      }),
    )
    renderWithQueryClient(view(order()))
    fireEvent.click(extendTo())
    fireEvent.click(await screen.findByRole('button', { name: 'Verlängern' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Erika Folge')
  })

  it.each([
    ['the loaner lasts until the pickup', order({ pickup_promised_at: LOANER_END })],
    ['the pickup is over', order({ pickup_promised_at: inDays(-1), scheduledEndAt: null })],
    ['the order is invoiced', order({ status: 'INVOICED' })],
    ['there is no loaner', order({ loanerBooking: null })],
  ])('shows no hint when %s', (_name, value) => {
    renderWithQueryClient(view(value))
    expect(notice()).toBeNull()
  })

  it('shows a member without loaner rights the hint but no way to change it, and asks nothing', () => {
    role = 'TECH'
    const { rerender } = renderWithQueryClient(view(order({ pickup_promised_at: LOANER_END })))
    rerender(view(order()))
    expect(notice()).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /verlängern/i })).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
