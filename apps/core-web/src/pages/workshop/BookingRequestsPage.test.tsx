import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import * as onlineBookingApi from '@/api/online-booking'
import * as freeSlotsApi from '@/api/workshop-free-slots'
import type { BookingRequestItem } from '@/api/online-booking'
import { deWorkshop } from '@/test/de-workshop'
import BookingRequestsPage from './BookingRequestsPage'

const copy = (deWorkshop as unknown as { bookingRequests: Record<string, string> & { reasons: Record<string, string> } })
  .bookingRequests

const accessRole = vi.hoisted(() => ({ current: 'OWNER' as 'OWNER' | 'TECH' }))

vi.mock('@/features/actions/use-action-access', async () => {
  const { accessForRole: forRole } = await import('@/access/test-access')
  return { useActionAccess: () => forRole(accessRole.current) }
})
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/api/workshop-free-slots', () => ({ useWorkshopFreeSlots: vi.fn() }))
vi.mock('@/api/online-booking', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/online-booking')>()),
  useBookingRequests: vi.fn(),
  useAcceptBookingRequest: vi.fn(),
  useRejectBookingRequest: vi.fn(),
}))

const request: BookingRequestItem = {
  id: 'req-1',
  customerName: 'Erika Muster',
  email: 'erika@example.com',
  plate: 'W 123 AB',
  phone: null,
  vehicleLabel: 'VW Golf',
  message: 'Bremsen quietschen',
  appointmentTypeName: 'Service',
  bayName: 'Bay 1',
  slotStartAt: '2026-12-10T09:00:00.000Z',
  slotEndAt: '2026-12-10T10:00:00.000Z',
  holdExpiresAt: '2026-12-09T09:00:00.000Z',
  openOrder: null,
}

const openOrder = { id: 'order-9', orderNumber: 'WO-2026-0010', scheduledStartAt: '2026-12-07T09:00:00.000Z' }

function mockList(state: { data?: BookingRequestItem[]; isError?: boolean }) {
  vi.mocked(onlineBookingApi.useBookingRequests).mockReturnValue({
    data: state.data,
    isError: state.isError ?? false,
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof onlineBookingApi.useBookingRequests>)
}

function mockMutations(accept = vi.fn().mockResolvedValue({}), reject = vi.fn().mockResolvedValue({})) {
  vi.mocked(onlineBookingApi.useAcceptBookingRequest).mockReturnValue({
    mutateAsync: accept,
    isPending: false,
  } as unknown as ReturnType<typeof onlineBookingApi.useAcceptBookingRequest>)
  vi.mocked(onlineBookingApi.useRejectBookingRequest).mockReturnValue({
    mutateAsync: reject,
    isPending: false,
  } as unknown as ReturnType<typeof onlineBookingApi.useRejectBookingRequest>)
  return { accept, reject }
}

function renderPage(initialEntry = '/workshop/booking-requests') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <BookingRequestsPage />
    </MemoryRouter>,
  )
}

describe('BookingRequestsPage', () => {
  beforeEach(() => {
    accessRole.current = 'OWNER'
    vi.mocked(toast.success).mockClear()
    vi.mocked(toast.error).mockClear()
  })
  afterEach(cleanup)

  it('lists a held request with its slot and accept, reschedule and reject buttons', () => {
    mockList({ data: [request] })
    mockMutations()
    renderPage()
    const card = screen.getByTestId('booking-request-card')
    expect(card.textContent).toContain('Erika Muster')
    expect(card.textContent).toContain('W 123 AB · VW Golf')
    expect(card.textContent).toContain('Bremsen quietschen')
    expect(within(card).getAllByRole('button').map((button) => button.textContent)).toEqual([copy.accept, copy.reschedule, copy.reject])
  })

  it('links phone and email and shows the bay; omits absent contact data', () => {
    mockList({ data: [{ ...request, phone: '+43 676 1234567' }, { ...request, id: 'req-2', phone: null, email: '', bayName: '' }] })
    mockMutations()
    renderPage()
    const [first, second] = screen.getAllByTestId('booking-request-card')
    expect(within(first).getByRole('link', { name: '+43 676 1234567' }).getAttribute('href')).toBe('tel:+436761234567')
    expect(within(first).getByRole('link', { name: 'erika@example.com' }).getAttribute('href')).toBe('mailto:erika@example.com')
    expect(first.textContent).toContain('Bay 1')
    expect(within(second).queryAllByRole('link')).toEqual([])
    expect(second.textContent).not.toContain(copy.bay)
  })

  it('shows the empty state without requests', () => {
    mockList({ data: [] })
    mockMutations()
    renderPage()
    expect(screen.getByText(copy.empty).textContent).toBe(copy.empty)
  })

  it('shows the error state when loading fails', () => {
    mockList({ isError: true })
    mockMutations()
    renderPage()
    expect(screen.getByRole('alert').textContent).toContain(copy.loadFailed)
  })

  it('accepts only after the confirm dialog and reports success', async () => {
    mockList({ data: [request] })
    const { accept } = mockMutations()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    expect(accept).not.toHaveBeenCalled()
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: copy.acceptConfirm }))
    await waitFor(() => expect(accept).toHaveBeenCalledWith({ id: 'req-1' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(copy.accepted))
  })

  it('shows the client-safe error of a 409 and closes the dialog', async () => {
    mockList({ data: [request] })
    const conflict = Object.assign(new Error('x'), {
      status: 409,
      data: { code: 'ONLINE_BOOKING_SLOT_TAKEN', message: 'The slot is no longer free.' },
    })
    mockMutations(vi.fn().mockRejectedValue(conflict))
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: copy.acceptConfirm }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(String(vi.mocked(toast.error).mock.calls[0]?.[0])).not.toBe('')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('lists the customer candidates of a 409 and accepts with the chosen customerId', async () => {
    mockList({ data: [request] })
    const conflict = Object.assign(new Error('x'), {
      status: 409,
      data: {
        code: 'ONLINE_BOOKING_CUSTOMER_CANDIDATES',
        candidates: [
          { id: 'c-1', firstName: 'Susi', lastName: 'Sorglos', email: 'susi@sorglos.at', phone: '+43 676 9876543', blockLevel: 'NONE' },
        ],
      },
    })
    const { accept } = mockMutations(vi.fn().mockRejectedValueOnce(conflict).mockResolvedValue({}))
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: copy.acceptConfirm }))
    const picker = await screen.findByTestId('booking-request-candidates')
    expect(picker.textContent).toContain('Susi Sorglos')
    expect(toast.error).not.toHaveBeenCalled()
    const confirm = within(screen.getByRole('dialog')).getByRole('button', { name: copy.candidateConfirm })
    expect((confirm as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(picker).getByRole('radio'))
    fireEvent.click(confirm)
    await waitFor(() => expect(accept).toHaveBeenLastCalledWith({ id: 'req-1', data: { customerId: 'c-1' } }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(copy.accepted))
  })

  it('does not carry the candidates or the chosen customer of a gone request over to the next accept', async () => {
    const other = { ...request, id: 'req-2', customerName: 'Max Muster' }
    mockList({ data: [request, other] })
    const conflict = Object.assign(new Error('x'), {
      status: 409,
      data: {
        code: 'ONLINE_BOOKING_CUSTOMER_CANDIDATES',
        candidates: [
          { id: 'c-1', firstName: 'Susi', lastName: 'Sorglos', email: 'susi@sorglos.at', phone: '+43 676 9876543', blockLevel: 'NONE' },
        ],
      },
    })
    const { accept } = mockMutations(vi.fn().mockRejectedValueOnce(conflict).mockResolvedValue({}))
    const view = renderPage()
    fireEvent.click(screen.getAllByRole('button', { name: copy.accept })[0])
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: copy.acceptConfirm }))
    const picker = await screen.findByTestId('booking-request-candidates')
    fireEvent.click(within(picker).getByRole('radio'))
    // Request A leaves the list (decided elsewhere): the dialog closes without onOpenChange.
    mockList({ data: [other] })
    view.rerender(
      <MemoryRouter initialEntries={['/workshop/booking-requests']}>
        <BookingRequestsPage />
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByTestId('booking-request-candidates')).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: copy.acceptConfirm }))
    await waitFor(() => expect(accept).toHaveBeenLastCalledWith({ id: 'req-2' }))
  })

  it('AUT-1887: shows the error state of the free-slot search', async () => {
    mockList({ data: [request] })
    mockMutations()
    vi.mocked(freeSlotsApi.useWorkshopFreeSlots).mockReturnValue({
      data: undefined,
      isError: true,
    } as unknown as ReturnType<typeof freeSlotsApi.useWorkshopFreeSlots>)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.reschedule }))
    expect((await screen.findByRole('alert')).textContent).toBe(copy.slotsError)
  })

  it('names the open order with a link and offers "add to order" instead of accept', () => {
    mockList({ data: [{ ...request, openOrder }] })
    mockMutations()
    renderPage()
    const card = screen.getByTestId('booking-request-card')
    const link = within(card).getByTestId('booking-request-open-order')
    expect(link.textContent).toBe(
      copy.openOrderOn.replace('{{orderNumber}}', 'WO-2026-0010').replace('{{date}}', '07.12.2026'),
    )
    expect(link.getAttribute('href')).toBe('/workshop/orders/order-9')
    expect(within(card).getAllByRole('button').map((button) => button.textContent)).toEqual([copy.attach, copy.reject])
  })

  it('attaches to the open order after the confirm dialog and reports the order', async () => {
    mockList({ data: [{ ...request, openOrder }] })
    const { accept } = mockMutations()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.attach }))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain(copy.attachTitle)
    expect(accept).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: copy.attachConfirm }))
    await waitFor(() =>
      expect(accept).toHaveBeenCalledWith({ id: 'req-1', data: { attachToOrderId: 'order-9' } }),
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(copy.attached.replace('{{orderNumber}}', 'WO-2026-0010')),
    )
  })

  it('offers "open order" in the toast of a VEHICLE_HAS_ACTIVE_ORDER 409 and opens that order', async () => {
    mockList({ data: [request] })
    const conflict = Object.assign(new Error('x'), {
      status: 409,
      data: { code: 'VEHICLE_HAS_ACTIVE_ORDER', orderId: 'order-9', orderNumber: 'WO-2026-0010' },
    })
    mockMutations(vi.fn().mockRejectedValue(conflict))
    render(
      <MemoryRouter initialEntries={['/workshop/booking-requests']}>
        <Routes>
          <Route path="/workshop/booking-requests" element={<BookingRequestsPage />} />
          <Route path="/workshop/orders/:id" element={<p>order-detail</p>} />
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: copy.acceptConfirm }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    const options = vi.mocked(toast.error).mock.calls[0]?.[1] as { action: { label: string; onClick: () => void } }
    expect(options.action.label).toBe(copy.openOrderAction)
    options.action.onClick()
    expect(await screen.findByText('order-detail')).toBeTruthy()
  })

  it('rejects with the preselected reason', async () => {
    mockList({ data: [request] })
    const { reject } = mockMutations()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.reject }))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain(copy.reasons.NO_CAPACITY)
    fireEvent.click(within(dialog).getByRole('button', { name: copy.rejectConfirm }))
    await waitFor(() => expect(reject).toHaveBeenCalledWith({ id: 'req-1', reason: 'NO_CAPACITY' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(copy.rejected))
  })

  it('opens the accept dialog from a Cmd+K link', async () => {
    mockList({ data: [request] })
    mockMutations()
    renderPage('/workshop/booking-requests?action=bookingRequest.accept.req1')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeNull())
    expect(within(screen.getByRole('dialog')).getByText(copy.acceptTitle).textContent).toBe(copy.acceptTitle)
  })

  it('offers no decision buttons without the decide permission', () => {
    accessRole.current = 'TECH'
    mockList({ data: [request] })
    mockMutations()
    renderPage()
    expect(screen.getByText('Erika Muster').textContent).toBe('Erika Muster')
    expect(screen.queryByRole('button', { name: copy.accept })).toBeNull()
    expect(screen.queryByRole('button', { name: copy.reject })).toBeNull()
  })
})
