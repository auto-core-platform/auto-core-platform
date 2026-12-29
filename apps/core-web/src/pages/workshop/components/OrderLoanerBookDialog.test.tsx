import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { toast } from 'sonner'

import { OrderLoanerBookDialog, type OrderLoanerBookTarget } from './OrderLoanerBookDialog'

const mutateAsync = vi.fn()
const refetch = vi.fn()
let availability: { data?: unknown; isError: boolean; isLoading: boolean } = { isError: false, isLoading: false }

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/loaner-vehicles', () => ({
  useCreateLoanerBooking: () => ({ mutateAsync, isPending: false }),
  useLoanerAvailability: () => ({ ...availability, refetch }),
}))

const target: OrderLoanerBookTarget = {
  orderId: 'order-1',
  orderNumber: 'WO-1',
  customerId: 'customer-1',
  customerName: 'Alex Example',
  schedule: { scheduledStartAt: '2099-01-02T08:00:00.000Z', scheduledEndAt: '2099-01-02T17:00:00.000Z' },
}

const vehicle = (id: string, displayName: string) => ({ id, displayName })
const free = (id: string, name: string) => ({ vehicle: vehicle(id, name), available: true })

describe('OrderLoanerBookDialog', () => {
  beforeEach(() => {
    vi.mocked(toast.error).mockClear()
    mutateAsync.mockReset()
    refetch.mockReset()
    availability = { isError: false, isLoading: false, data: { data: [free('v1', 'Polo'), { vehicle: vehicle('v2', 'Golf'), available: false }] } }
  })

  it('names each free car with its plate (AUT-4000)', () => {
    availability.data = { data: [{ vehicle: { ...vehicle('v1', 'VW Polo'), vehicle: { plate: 'W-ERS1UA' } }, available: true }] }
    render(<OrderLoanerBookDialog target={target} onClose={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'W-ERS1UA · VW Polo' })).toBeInTheDocument()
  })

  // WHEN the dialog opens THEN only free cars are listed and booking needs a choice.
  it('lists only free cars and books the chosen one for the order and its customer', async () => {
    const onClose = vi.fn()
    mutateAsync.mockResolvedValue({})
    render(<OrderLoanerBookDialog target={target} onClose={onClose} />)

    expect(screen.queryByText('Golf')).toBeNull()
    expect(screen.getByRole('button', { name: 'orderLoaner.book' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Polo' }))
    fireEvent.click(screen.getByRole('button', { name: 'orderLoaner.book' }))

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        loanerVehicleId: 'v1',
        customerId: 'customer-1',
        workshopOrderId: 'order-1',
        plannedFrom: '2099-01-02T08:00:00.000Z',
        plannedTo: '2099-01-02T17:00:00.000Z',
      }),
    )
  })

  it('keeps the dialog open and reloads the free cars when the booking is refused', async () => {
    const onClose = vi.fn()
    mutateAsync.mockRejectedValue(new Error('Wagen im Zeitraum nicht frei'))
    render(<OrderLoanerBookDialog target={target} onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Polo' }))
    fireEvent.click(screen.getByRole('button', { name: 'orderLoaner.book' }))

    await waitFor(() => expect(refetch).toHaveBeenCalledOnce())
    expect(toast.error).toHaveBeenCalledWith('loaner.toast.bookingFailed')
    expect(onClose).not.toHaveBeenCalled()
  })

  it.each([
    ['no free car', { isError: false, isLoading: false, data: { data: [] } }, 'orderLoaner.noneFree'],
    ['a failed request', { isError: true, isLoading: false }, 'loaner.availability.loadFailed'],
    ['loading', { isError: false, isLoading: true }, 'loaner.availability.loading'],
  ])('shows the %s state and cannot book', (_name, state, text) => {
    availability = state
    render(<OrderLoanerBookDialog target={target} onClose={vi.fn()} />)
    expect(screen.getByText(text).textContent).toBe(text)
    expect(screen.getByRole('button', { name: 'orderLoaner.book' })).toBeDisabled()
  })

  it('asks for a valid period when the end is not after the start', () => {
    render(<OrderLoanerBookDialog target={target} onClose={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('loaner.plannedTo'), { target: { value: '2099-01-01T08:00' } })
    expect(screen.getByRole('alert').textContent).toBe('loaner.availability.invalidRange')
    expect(screen.getByRole('button', { name: 'orderLoaner.book' })).toBeDisabled()
  })

  // AUT-2480: a disabled "Buchen" says why as a visible line, never only as title; the line is gone once a car is chosen.
  it('shows the reason under the disabled book button until a car is chosen', () => {
    render(<OrderLoanerBookDialog target={target} onClose={vi.fn()} />)
    const book = screen.getByRole('button', { name: 'orderLoaner.book' })
    expect(book).not.toHaveAttribute('title')
    const reason = screen.getByTestId('disabled-reason')
    expect(reason.textContent).toBe('orderLoaner.reason.select')
    expect(book.getAttribute('aria-describedby')).toBe(reason.id)

    fireEvent.click(screen.getByRole('button', { name: 'Polo' }))
    expect(screen.getByRole('button', { name: 'orderLoaner.book' })).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
  })

  // AUT-3997: the booking warns about an expired Pickerl and still books.
  it('warns about an expired Pickerl of the chosen car without blocking', () => {
    const pickerl = { dueMonth: '2024-01', latestValidUntil: '2024-05-31' }
    availability = { isError: false, isLoading: false, data: { data: [{ vehicle: { ...vehicle('v1', 'Polo'), pickerl }, available: true }] } }
    render(<OrderLoanerBookDialog target={target} onClose={vi.fn()} />)
    expect(screen.queryByTestId('loaner-pickerl-notice')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Polo' }))
    expect(screen.getByTestId('loaner-pickerl-notice').textContent).toBe('loaner.pickerl.expired · loaner.pickerl.handOverClosed')
    expect(screen.getByRole('button', { name: 'orderLoaner.book' })).toBeEnabled()
  })

  // AUT-4002: a loan over 14 days needs a confirmation before the API accepts it.
  it('blocks a long period until confirmed, sends the confirmation and asks again for another date', async () => {
    mutateAsync.mockResolvedValue({})
    const long = { ...target, schedule: { scheduledStartAt: '2099-01-02T08:00:00.000Z', scheduledEndAt: '2099-01-30T17:00:00.000Z' } }
    render(<OrderLoanerBookDialog target={long} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Polo' }))
    const book = screen.getByRole('button', { name: 'orderLoaner.book' })
    expect(book).toBeDisabled()
    expect(screen.getByTestId('disabled-reason').textContent).toBe('loaner.longPeriod.required')

    fireEvent.click(screen.getByRole('checkbox'))
    expect(book).toBeEnabled()
    fireEvent.change(screen.getByLabelText('loaner.plannedTo'), { target: { value: '2101-01-30T17:00' } })
    expect(screen.getByRole('checkbox')).not.toBeChecked()

    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Polo' }))
    fireEvent.click(screen.getByRole('button', { name: 'orderLoaner.book' }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ confirmLongPeriod: true })))
  })

  it('renders nothing without a target', () => {
    const { container } = render(<OrderLoanerBookDialog target={null} onClose={vi.fn()} />)
    expect(container.innerHTML).toBe('')
  })
})
