import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import * as onlineBookingApi from '@/api/online-booking'
import * as freeSlotsApi from '@/api/workshop-free-slots'
import type { BookingRequestItem, BookingRequestMatch } from '@/api/online-booking'
import { deWorkshop } from '@/test/de-workshop'
import BookingRequestsPage from './BookingRequestsPage'

const copy = (deWorkshop as unknown as {
  bookingRequests: Record<string, string> & {
    reasons: Record<string, string>
    match: { customer: Record<string, string>; vehicle: Record<string, string> }
  }
})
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
  useBookingRequestMatch: vi.fn(),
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
  customerStatus: 'MATCHED',
  vehicleStatus: 'KNOWN',
}

const exactMatch: BookingRequestMatch = {
  customerStatus: 'MATCHED',
  customer: { id: 'c-1', firstName: 'Erika', lastName: 'Muster', email: 'erika@example.com', phone: null, blockLevel: 'NONE' },
  candidates: [],
  vehicleStatus: 'KNOWN',
  vehicle: { id: 'v-1', plate: 'W 123 AB', label: 'VW Golf', customerId: 'c-1' },
}
const newMatch: BookingRequestMatch = {
  customerStatus: 'NEW',
  customer: null,
  candidates: [],
  vehicleStatus: 'NEW',
  vehicle: null,
}
const candidateMatch: BookingRequestMatch = {
  customerStatus: 'CANDIDATES',
  customer: null,
  candidates: [
    { id: 'c-2', firstName: 'Susi', lastName: 'Sorglos', email: 'susi@sorglos.at', phone: '+43 676 9876543', blockLevel: 'NONE' },
  ],
  vehicleStatus: 'OTHER_OWNER',
  vehicle: { id: 'v-2', plate: 'W 123 AB', label: 'VW Golf', customerId: 'c-9' },
}

function mockMatch(match: BookingRequestMatch | 'loading' | 'error' = exactMatch) {
  vi.mocked(onlineBookingApi.useBookingRequestMatch).mockReturnValue({
    data: typeof match === 'string' ? undefined : match,
    isError: match === 'error',
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof onlineBookingApi.useBookingRequestMatch>)
}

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
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <BookingRequestsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('BookingRequestsPage', () => {
  beforeEach(() => {
    accessRole.current = 'OWNER'
    mockMatch()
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

  it('shows the match status of customer and vehicle on the card', () => {
    mockList({ data: [request] })
    mockMutations()
    renderPage()
    const badges = screen.getByTestId('booking-request-match-badges')
    expect(badges.textContent).toContain(copy.match.customer.MATCHED)
    expect(badges.textContent).toContain(copy.match.vehicle.KNOWN)
  })

  it('shows new-customer and new-vehicle badges when nothing matches', () => {
    mockList({ data: [{ ...request, customerStatus: 'NEW', vehicleStatus: 'NEW' }] })
    mockMutations()
    renderPage()
    const badges = screen.getByTestId('booking-request-match-badges')
    expect(badges.textContent).toContain(copy.match.customer.NEW)
    expect(badges.textContent).toContain(copy.match.vehicle.NEW)
  })

  it('accepts the preselected customer and vehicle after the confirm dialog and reports success', async () => {
    mockList({ data: [request] })
    const { accept } = mockMutations()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    expect(accept).not.toHaveBeenCalled()
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('Erika Muster')
    expect(within(dialog).getByRole('link', { name: `${copy.open}: Erika Muster` }).getAttribute('href')).toBe('/customers/c-1')
    expect(within(dialog).getByRole('link', { name: `${copy.open}: W 123 AB` }).getAttribute('href')).toBe('/vehicles/v-1')
    fireEvent.click(within(dialog).getByRole('button', { name: copy.acceptConfirm }))
    await waitFor(() => expect(accept).toHaveBeenCalledWith({ id: 'req-1', data: { customerId: 'c-1', vehicleId: 'v-1' } }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(copy.accepted))
  })

  it('creates a new customer and vehicle only through the explicit choice', async () => {
    mockMatch(newMatch)
    mockList({ data: [request] })
    const { accept } = mockMutations()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    const dialog = screen.getByRole('dialog')
    const choice = within(within(dialog).getByTestId('booking-request-candidates')).getByRole('radio', { name: copy.createNew })
    expect((choice as HTMLInputElement).checked).toBe(true)
    fireEvent.click(within(dialog).getByRole('button', { name: copy.acceptConfirm }))
    await waitFor(() => expect(accept).toHaveBeenCalledWith({ id: 'req-1', data: { createCustomer: true } }))
  })

  it('requires a choice among candidates and a vehicle of another owner before accepting', async () => {
    mockMatch(candidateMatch)
    mockList({ data: [request] })
    const { accept } = mockMutations()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    const dialog = screen.getByRole('dialog')
    const picker = within(dialog).getByTestId('booking-request-candidates')
    expect(picker.textContent).toContain('Susi Sorglos')
    expect(within(dialog).getByTestId('booking-request-vehicle').textContent).toContain(copy.ownerOther)
    const confirm = within(dialog).getByRole('button', { name: copy.acceptConfirm })
    expect((confirm as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(picker).getByRole('radio', { name: /Susi Sorglos/ }))
    expect((confirm as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(within(dialog).getByTestId('booking-request-vehicle')).getAllByRole('radio')[0])
    fireEvent.click(confirm)
    await waitFor(() => expect(accept).toHaveBeenCalledWith({ id: 'req-1', data: { customerId: 'c-2', vehicleId: 'v-2' } }))
  })

  it('shows a retry when the match preview fails and blocks accepting', () => {
    mockMatch('error')
    mockList({ data: [request] })
    mockMutations()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('alert').textContent).toContain(copy.matchFailed)
    expect(within(dialog).queryByRole('button', { name: copy.acceptConfirm })).toBeNull()
    expect(within(dialog).getByRole('button', { name: copy.retry }).textContent).toBe(copy.retry)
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

  it('does not carry the chosen customer of a gone request over to the next accept', async () => {
    const other = { ...request, id: 'req-2', customerName: 'Max Muster' }
    mockMatch(candidateMatch)
    mockList({ data: [request, other] })
    const view = renderPage()
    fireEvent.click(screen.getAllByRole('button', { name: copy.accept })[0])
    fireEvent.click(within(screen.getByTestId('booking-request-candidates')).getByRole('radio', { name: /Susi Sorglos/ }))
    mockList({ data: [other] })
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/workshop/booking-requests']}>
          <BookingRequestsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    const radios = within(screen.getByTestId('booking-request-candidates')).getAllByRole('radio') as HTMLInputElement[]
    expect(radios.some((radio) => radio.checked)).toBe(false)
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
