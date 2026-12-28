import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { formatDateTime } from '@/lib/format'

import * as onlineBookingApi from '@/api/online-booking'
import * as freeSlotsApi from '@/api/workshop-free-slots'
import type { BookingRequestHistoryItem, BookingRequestItem, BookingRequestMatch } from '@/api/online-booking'
import { deWorkshop } from '@/test/de-workshop'
import BookingRequestsPage from './BookingRequestsPage'

const copy = (deWorkshop as unknown as {
  bookingRequests: Record<string, string> & {
    reasons: Record<string, string>
    previewReasons: Record<string, string>
    match: { customer: Record<string, string>; vehicle: Record<string, string> }
  }
})
  .bookingRequests
const recordCopy = (deWorkshop as unknown as { bookingRequests: { newRecord: Record<string, string> } }).bookingRequests.newRecord

const accessRole = vi.hoisted(() => ({ current: 'OWNER' as 'OWNER' | 'TECH' }))

vi.mock('@/features/actions/use-action-access', async () => {
  const { accessForRole: forRole } = await import('@/access/test-access')
  return { useActionAccess: () => forRole(accessRole.current) }
})
const bookingSwitch = vi.hoisted(() => ({ on: true }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { onlineBookingEnabled: bookingSwitch.on } }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/api/workshop-free-slots', () => ({ useWorkshopFreeSlots: vi.fn() }))
vi.mock('@/api/online-booking', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/online-booking')>()),
  useBookingRequests: vi.fn(),
  useBookingRequestMatch: vi.fn(),
  useAcceptBookingRequest: vi.fn(),
  useRejectBookingRequest: vi.fn(),
  useBookingRequestHistory: vi.fn(() => ({ data: undefined })),
  useSetBookingRetentionHold: vi.fn(),
  useOnlineBookingSettings: vi.fn(),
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
  workMinutes: 60,
  holdExpiresAt: '2026-12-09T09:00:00.000Z',
  customerStatus: 'MATCHED',
  vehicleStatus: 'KNOWN',
  openOrder: null, plateHolderName: null,
}

const openOrder = { id: 'order-9', orderNumber: 'WO-2026-0010', scheduledStartAt: '2026-12-07T09:00:00.000Z', separateAllowed: false, customerName: 'Erika Muster', requesterMatches: true }

const exactMatch: BookingRequestMatch = {
  customerStatus: 'MATCHED',
  customer: { id: 'c-1', firstName: 'Erika', lastName: 'Muster', companyName: null, email: 'erika@example.com', phone: null, blockLevel: 'NONE' },
  candidates: [],
  vehicleStatus: 'KNOWN',
  vehicle: { id: 'v-1', plate: 'W 123 AB', label: 'VW Golf', customerId: 'c-1', ownerName: null },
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
    { id: 'c-2', firstName: 'Susi', lastName: 'Sorglos', companyName: null, email: 'susi@sorglos.at', phone: '+43 676 9876543', blockLevel: 'NONE' },
  ],
  vehicleStatus: 'OTHER_OWNER',
  vehicle: { id: 'v-2', plate: 'W 123 AB', label: 'VW Golf', customerId: 'c-9', ownerName: null },
}

function mockMatch(match: BookingRequestMatch | 'loading' | 'error' = exactMatch) {
  vi.mocked(onlineBookingApi.useBookingRequestMatch).mockReturnValue({
    data: typeof match === 'string' ? undefined : match,
    isError: match === 'error',
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof onlineBookingApi.useBookingRequestMatch>)
}

const refetchList = vi.fn()

function mockList(state: { data?: BookingRequestItem[]; isError?: boolean }) {
  vi.mocked(onlineBookingApi.useBookingRequests).mockReturnValue({
    data: state.data,
    isError: state.isError ?? false,
    refetch: refetchList,
  } as unknown as ReturnType<typeof onlineBookingApi.useBookingRequests>)
}

function mockMutations(accept = vi.fn().mockResolvedValue({ orderId: 'order-1', orderNumber: 'WO-2026-0010' }), reject = vi.fn().mockResolvedValue({})) {
  vi.mocked(onlineBookingApi.useAcceptBookingRequest).mockReturnValue({
    mutateAsync: accept,
    isPending: false,
  } as unknown as ReturnType<typeof onlineBookingApi.useAcceptBookingRequest>)
  vi.mocked(onlineBookingApi.useRejectBookingRequest).mockReturnValue({
    mutateAsync: reject,
    isPending: false,
  } as unknown as ReturnType<typeof onlineBookingApi.useRejectBookingRequest>)
  const hold = vi.fn()
  vi.mocked(onlineBookingApi.useSetBookingRetentionHold).mockReturnValue({
    mutate: hold,
    isPending: false,
  } as unknown as ReturnType<typeof onlineBookingApi.useSetBookingRetentionHold>)
  return { accept, reject, hold }
}

function acceptedText(number: string) {
  return copy.acceptedAt.replace('{{number}}', number).replace('{{when}}', formatDateTime(request.slotStartAt))
}

function renderPage(initialEntry = '/workshop/booking-requests') {
  const client = new QueryClient()
  const ui = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <BookingRequestsPage />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const view = render(ui())
  return { ...view, refresh: () => view.rerender(ui()) }
}

const NOW = '2026-12-08T09:00:00.000Z'

describe('BookingRequestsPage', () => {
  beforeEach(() => {
    // The hold of the fixture ends a day after this instant, so the cards stay open whatever day CI runs.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
    accessRole.current = 'OWNER'
    refetchList.mockClear()
    vi.mocked(onlineBookingApi.useOnlineBookingSettings).mockReturnValue({
      data: { publicSlug: 'autohaus-test' },
    } as unknown as ReturnType<typeof onlineBookingApi.useOnlineBookingSettings>)
    mockMatch()
    vi.mocked(toast.success).mockClear()
    vi.mocked(toast.error).mockClear()
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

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

  it('AUT-3805: WHEN a hold was moved past a weekend THEN the card shows that end', () => {
    const holdExpiresAt = '2026-12-14T08:30:00.000Z'
    mockList({ data: [{ ...request, slotStartAt: '2026-12-16T09:00:00.000Z', holdExpiresAt }] })
    mockMutations()
    renderPage()
    expect(screen.getByTestId('booking-request-card').textContent).toContain(formatDateTime(holdExpiresAt))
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

  it('filters the list by the q search param and shows the no-match state', async () => {
    mockList({ data: [request, { ...request, id: 'req-2', customerName: 'Anna Alpin', plate: 'IL-4WD1' }] })
    mockMutations()
    renderPage('/workshop/booking-requests?q=il4wd1')
    expect(screen.getAllByTestId('booking-request-card')).toHaveLength(1)
    expect(screen.getByTestId('booking-request-card').textContent).toContain('Anna Alpin')
    const search = screen.getByRole('searchbox', { name: copy.openSearchLabel })
    expect((search as HTMLInputElement).value).toBe('il4wd1')
    // The term is debounced into the URL, the list follows the URL.
    fireEvent.change(search, { target: { value: 'niemand' } })
    await waitFor(() => expect(screen.queryByTestId('booking-request-card')).toBeNull())
    expect(screen.getByText(copy.noMatch)).toBeTruthy()
    fireEvent.change(search, { target: { value: '' } })
    await waitFor(() => expect(screen.getAllByTestId('booking-request-card')).toHaveLength(2))
  })

  it('shows the error state when loading fails', () => {
    mockList({ isError: true })
    mockMutations()
    renderPage()
    expect(screen.getByRole('alert').textContent).toContain(copy.loadFailed)
  })

  it('AUT-1896: retries loading from the error state', () => {
    mockList({ isError: true })
    mockMutations()
    renderPage()
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Erneut versuchen' }))
    expect(refetchList).toHaveBeenCalledTimes(1)
  })

  it('AUT-1896: empty state copies the booking link and opens the history', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    mockList({ data: [] })
    mockMutations()
    vi.mocked(onlineBookingApi.useBookingRequestHistory).mockReturnValue({
      data: { pages: [{ items: [], nextCursor: null, expiredThisWeek: 0 }] },
      isError: false,
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: vi.fn(),
    } as unknown as ReturnType<typeof onlineBookingApi.useBookingRequestHistory>)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.copyLink }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/book/autohaus-test`))
    expect(toast.success).toHaveBeenCalledWith(copy.linkCopied)
    fireEvent.click(screen.getByRole('button', { name: copy.viewHistory }))
    await waitFor(() => expect(screen.queryByRole('button', { name: copy.copyLink })).toBeNull())
  })

  it('AUT-1896: empty state hides the copy button without settings read access', () => {
    accessRole.current = 'TECH'
    mockList({ data: [] })
    mockMutations()
    renderPage()
    expect(screen.getByText(copy.empty)).toBeTruthy()
    expect(screen.queryByRole('button', { name: copy.copyLink })).toBeNull()
    expect(onlineBookingApi.useOnlineBookingSettings).toHaveBeenCalledWith({ enabled: false })
    expect(screen.getByRole('button', { name: copy.viewHistory })).toBeTruthy()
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

  it('AUT-3780: names the holder of the plate on the card and in the dialog, with nothing preselected', () => {
    const holder = copy.plateHolder.replace('{{plate}}', 'W 123 AB').replace('{{owner}}', 'Max Mustermann')
    mockMatch({ ...candidateMatch, vehicle: { ...candidateMatch.vehicle!, ownerName: 'Max Mustermann' } })
    mockList({ data: [{ ...request, customerStatus: 'CANDIDATES', vehicleStatus: 'OTHER_OWNER', plateHolderName: 'Max Mustermann' }] })
    mockMutations()
    renderPage()
    const badges = screen.getByTestId('booking-request-match-badges')
    expect(badges.textContent).toContain(copy.match.customer.CANDIDATES)
    expect(badges.textContent).toContain(holder)
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByTestId('booking-request-vehicle').textContent).toContain(holder)
    expect(within(dialog).getAllByRole('radio').filter((radio) => (radio as HTMLInputElement).checked)).toEqual([])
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
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        acceptedText('WO-2026-0010'),
        { action: { label: copy.openOrder.replace('{{number}}', 'WO-2026-0010'), onClick: expect.any(Function) } },
      ),
    )
  })

  it('offers no order action when the answer carries no orderId', async () => {
    mockMutations(vi.fn().mockResolvedValue({ orderId: null, orderNumber: null }))
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: copy.acceptConfirm }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(acceptedText(copy.order), undefined),
    )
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
    // No createCustomer: the server matches again, in case the customer exists by now (AUT-3779).
    await waitFor(() => expect(accept).toHaveBeenCalledWith({ id: 'req-1', data: {} }))
  })

  it('AUT-3779: drops the preselected new customer when a refreshed preview finds one', () => {
    mockMatch(newMatch)
    mockList({ data: [request] })
    mockMutations()
    const { refresh } = renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    mockMatch({ ...exactMatch, vehicleStatus: 'NEW', vehicle: null })
    refresh()
    const dialog = screen.getByRole('dialog')
    expect((within(dialog).getByRole('radio', { name: /Erika Muster/ }) as HTMLInputElement).checked).toBe(true)
  })

  it('AUT-3779: names the other name on an e-mail match, preselects nothing and creates the new customer', async () => {
    mockMatch(exactMatch)
    mockList({ data: [{ ...request, customerName: 'Petra Muster', email: 'erika@example.com' }] })
    const { accept } = mockMutations()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    const dialog = screen.getByRole('dialog')
    const picker = within(dialog).getByTestId('booking-request-candidates')
    expect(picker.textContent).toContain(copy.nameDiffers.replace('{{name}}', 'Petra Muster'))
    expect(within(dialog).getAllByRole('radio').filter((radio) => (radio as HTMLInputElement).checked)).toEqual([])
    const confirm = within(dialog).getByRole('button', { name: copy.acceptConfirm })
    expect((confirm as HTMLButtonElement).disabled).toBe(true)
    expect(within(dialog).getByTestId('disabled-reason').textContent).toBe(copy.selectionMissing)
    fireEvent.click(within(picker).getByRole('radio', { name: copy.createNew }))
    fireEvent.click(within(within(dialog).getByTestId('booking-request-vehicle')).getByRole('radio', { name: /W 123 AB/ }))
    expect(within(dialog).queryByTestId('disabled-reason')).toBeNull()
    fireEvent.click(confirm)
    await waitFor(() => expect(accept).toHaveBeenCalledWith({ id: 'req-1', data: { createCustomer: true, vehicleId: 'v-1' } }))
  })

  it('AUT-3807: shows every stored value of the new records and sends the corrected ones', async () => {
    mockMatch(newMatch)
    mockList({ data: [{ ...request, customerName: 'Erika Mustr', phone: '0660 111111' }] })
    const { accept } = mockMutations()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    const dialog = screen.getByRole('dialog')
    const value = (label: string) => (within(dialog).getByLabelText(label) as HTMLInputElement).value
    expect(value(recordCopy.firstName)).toBe('Erika')
    expect(value(recordCopy.lastName)).toBe('Mustr')
    expect(value(recordCopy.phone)).toBe('0660 111111')
    expect(value(recordCopy.email)).toBe('erika@example.com')
    expect(value(recordCopy.plate)).toBe('W 123 AB')
    fireEvent.change(within(dialog).getByLabelText(recordCopy.lastName), { target: { value: 'Muster' } })
    fireEvent.change(within(dialog).getByLabelText(recordCopy.plate), { target: { value: 'W 124 AB' } })
    fireEvent.click(within(dialog).getByRole('button', { name: copy.acceptConfirm }))
    await waitFor(() =>
      expect(accept).toHaveBeenCalledWith({
        id: 'req-1',
        data: { newCustomer: { lastName: 'Muster' }, newVehicle: { plate: 'W 124 AB' } },
      }),
    )
  })

  it('AUT-3807: an invalid value disables accept and names the reason under the button', () => {
    mockMatch(newMatch)
    mockList({ data: [request] })
    mockMutations()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    const dialog = screen.getByRole('dialog')
    const confirm = within(dialog).getByRole('button', { name: copy.acceptConfirm }) as HTMLButtonElement
    fireEvent.change(within(dialog).getByLabelText(recordCopy.firstName), { target: { value: '' } })
    fireEvent.change(within(dialog).getByLabelText(recordCopy.lastName), { target: { value: '' } })
    expect(confirm.disabled).toBe(true)
    expect(within(dialog).getByTestId('disabled-reason').textContent).toBe(recordCopy.nameMissing)
    expect(confirm.getAttribute('aria-describedby')).toBe(within(dialog).getByTestId('disabled-reason').id)
  })

  it('AUT-3807: offers no value fields for existing records and focuses accept', () => {
    mockList({ data: [request] })
    mockMutations()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByLabelText(recordCopy.lastName)).toBeNull()
    expect(within(dialog).queryByLabelText(recordCopy.plate)).toBeNull()
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: copy.acceptConfirm }))
  })

  it('AUT-3807: focuses the first open choice', () => {
    mockMatch(candidateMatch)
    mockList({ data: [request] })
    mockMutations()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    const picker = within(screen.getByRole('dialog')).getByTestId('booking-request-candidates')
    expect(document.activeElement).toBe(within(picker).getAllByRole('radio')[0])
  })

  it('AUT-3807: a refused value keeps the dialog and the corrections', async () => {
    mockMatch(newMatch)
    mockList({ data: [request] })
    mockMutations(vi.fn().mockRejectedValue({ response: { status: 400, data: { code: 'CUSTOMER_VALIDATION_FAILED' } } }))
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(recordCopy.lastName), { target: { value: 'Muster-Berger' } })
    fireEvent.click(within(dialog).getByRole('button', { name: copy.acceptConfirm }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect((within(screen.getByRole('dialog')).getByLabelText(recordCopy.lastName) as HTMLInputElement).value).toBe('Muster-Berger')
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

  it('AUT-2330: keeps the dialog open on an owner mismatch, names the owner and retries with that vehicle', async () => {
    const mismatch = {
      response: {
        status: 409,
        data: {
          code: 'ONLINE_BOOKING_VEHICLE_OWNER_MISMATCH',
          vehicle: { id: 'v-9', plate: 'W-123AB', label: 'VW Golf', ownerName: 'Max Mustermann' },
        },
      },
    }
    mockMatch(exactMatch)
    mockList({ data: [request] })
    const { accept } = mockMutations(vi.fn().mockRejectedValueOnce(mismatch).mockResolvedValue({ orderId: 'order-1', orderNumber: 'WO-2026-0010' }))
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: copy.acceptConfirm }))
    const notice = await screen.findByTestId('booking-request-owner-conflict')
    expect(notice.textContent).toContain(copy.ownerConflict.replace('{{plate}}', 'W-123AB').replace('{{owner}}', 'Max Mustermann'))
    expect(toast.error).not.toHaveBeenCalled()
    fireEvent.click(within(notice).getByRole('button', { name: copy.useVehicle }))
    await waitFor(() => expect(accept).toHaveBeenLastCalledWith({ id: 'req-1', data: expect.objectContaining({ vehicleId: 'v-9' }) }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('AUT-2330/AUT-3807: an edit after the owner conflict drops the stored retry, so the corrected values are sent', async () => {
    const mismatch = {
      response: {
        status: 409,
        data: {
          code: 'ONLINE_BOOKING_VEHICLE_OWNER_MISMATCH',
          vehicle: { id: 'v-9', plate: 'G 1 XY', label: 'VW Golf', ownerName: 'Max Mustermann' },
        },
      },
    }
    mockMatch(newMatch)
    mockList({ data: [{ ...request, customerName: 'Erika Mustr' }] })
    const { accept } = mockMutations(
      vi.fn().mockRejectedValueOnce(mismatch).mockRejectedValueOnce(mismatch).mockResolvedValue({ orderId: 'order-1', orderNumber: 'WO-2026-0010' }),
    )
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(recordCopy.plate), { target: { value: 'G 1 XY' } })
    fireEvent.click(within(dialog).getByRole('button', { name: copy.acceptConfirm }))
    await screen.findByTestId('booking-request-owner-conflict')

    fireEvent.change(within(dialog).getByLabelText(recordCopy.lastName), { target: { value: 'Muster' } })
    expect(screen.queryByTestId('booking-request-owner-conflict')).toBeNull()

    fireEvent.click(within(dialog).getByRole('button', { name: copy.acceptConfirm }))
    const notice = await screen.findByTestId('booking-request-owner-conflict')
    fireEvent.click(within(notice).getByRole('button', { name: copy.useVehicle }))
    await waitFor(() =>
      expect(accept).toHaveBeenLastCalledWith({
        id: 'req-1',
        data: { newCustomer: { lastName: 'Muster' }, newVehicle: { plate: 'G 1 XY' }, vehicleId: 'v-9' },
      }),
    )
  })

  it('AUT-3807: a new choice after the owner conflict also drops the stored retry', async () => {
    const mismatch = { response: { status: 409, data: { code: 'ONLINE_BOOKING_VEHICLE_OWNER_MISMATCH', vehicle: { id: 'v-9', plate: 'W 123 AB' } } } }
    mockMatch(newMatch)
    mockList({ data: [request] })
    mockMutations(vi.fn().mockRejectedValue(mismatch))
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: copy.acceptConfirm }))
    await screen.findByTestId('booking-request-owner-conflict')
    fireEvent.click(within(dialog).getByRole('checkbox', { name: copy.newCustomerCompany }))
    expect(screen.queryByTestId('booking-request-owner-conflict')).toBeNull()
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

  it('names the open order with a link and offers "add to order" instead of accept and reschedule', () => {
    mockList({ data: [{ ...request, openOrder }] })
    mockMutations()
    renderPage()
    const card = screen.getByTestId('booking-request-card')
    const link = within(card).getByTestId('booking-request-open-order')
    expect(link.textContent).toBe(
      copy.existingOrderOn.replace('{{orderNumber}}', 'WO-2026-0010').replace('{{date}}', '07.12.2026'),
    )
    expect(link.getAttribute('href')).toBe('/workshop/orders/order-9')
    expect(within(card).getAllByRole('button').map((button) => button.textContent)).toEqual([copy.attach, copy.reject])
  })

  it('AUT-3776: offers a separate appointment next to an open order of another day and accepts without attaching', async () => {
    mockList({ data: [{ ...request, openOrder: { ...openOrder, separateAllowed: true } }] })
    const { accept } = mockMutations()
    renderPage()
    const card = screen.getByTestId('booking-request-card')
    expect(within(card).getByTestId('booking-request-open-order').getAttribute('href')).toBe('/workshop/orders/order-9')
    expect(within(card).getAllByRole('button').map((button) => button.textContent)).toEqual([
      copy.acceptSeparate,
      copy.attach,
      copy.reschedule,
      copy.reject,
    ])
    fireEvent.click(within(card).getByRole('button', { name: copy.acceptSeparate }))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain(copy.acceptTitle)
    fireEvent.click(await within(dialog).findByRole('button', { name: copy.acceptConfirm }))
    await waitFor(() => expect(accept).toHaveBeenCalledTimes(1))
    expect((accept.mock.calls[0]?.[0] as { data: Record<string, unknown> }).data).not.toHaveProperty('attachToOrderId')
  })

  it('attaches to the open order after the confirm dialog, without a customer or vehicle choice', async () => {
    mockList({ data: [{ ...request, openOrder }] })
    const { accept } = mockMutations()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.attach }))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain(copy.attachTitle)
    expect(within(dialog).queryByTestId('booking-request-candidates')).toBeNull()
    expect(accept).not.toHaveBeenCalled()
    expect(within(dialog).getAllByTestId('booking-request-attach-release')).toHaveLength(1)
    expect(within(dialog).getByTestId('booking-request-attach-release').textContent).toBe(
      copy.attachReleased
        .replace('{{orderSlot}}', formatDateTime(openOrder.scheduledStartAt))
        .replace('{{wishSlot}}', formatDateTime(request.slotStartAt)),
    )
    fireEvent.click(within(dialog).getByRole('button', { name: copy.attachConfirm }))
    await waitFor(() => expect(accept).toHaveBeenCalledWith({ id: 'req-1', data: { attachToOrderId: 'order-9' } }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(copy.attached.replace('{{orderNumber}}', 'WO-2026-0010'), {
        action: { label: copy.openOrderAction, onClick: expect.any(Function) },
      }),
    )
  })

  it('AUT-3816: a matching customer sees no extra warning, checkbox or reason line', () => {
    mockList({ data: [{ ...request, openOrder }] })
    mockMutations()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.attach }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByTestId('booking-request-other-requester')).toBeNull()
    expect(within(dialog).queryByTestId('disabled-reason')).toBeNull()
    expect(within(dialog).getByRole('button', { name: copy.attachConfirm })).toHaveProperty('disabled', false)
  })

  it('AUT-3816: for another person names both, stays locked until ticked, then sends the confirmation', async () => {
    mockList({ data: [{ ...request, openOrder: { ...openOrder, customerName: 'Elisabeth Wagner', requesterMatches: false } }] })
    const { accept } = mockMutations()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.attach }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByTestId('booking-request-other-requester').textContent).toContain(
      copy.attachOtherPerson.replace('{{customer}}', 'Elisabeth Wagner').replace('{{requester}}', 'Erika Muster'),
    )
    const confirm = within(dialog).getByRole('button', { name: copy.attachConfirm })
    expect(confirm).toHaveProperty('disabled', true)
    expect(within(dialog).getByTestId('disabled-reason').textContent).toBe(copy.attachOtherReason)
    fireEvent.click(within(dialog).getByRole('checkbox', { name: copy.attachOtherConfirm }))
    expect(within(dialog).queryByTestId('disabled-reason')).toBeNull()
    fireEvent.click(confirm)
    await waitFor(() =>
      expect(accept).toHaveBeenCalledWith({ id: 'req-1', data: { attachToOrderId: 'order-9', confirmOtherRequester: true } }),
    )
  })

  it('AUT-3816: names an order without a customer', () => {
    mockList({ data: [{ ...request, openOrder: { ...openOrder, customerName: null, requesterMatches: false } }] })
    mockMutations()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.attach }))
    expect(screen.getByRole('dialog').textContent).toContain(copy.attachNoCustomer.replace('{{requester}}', 'Erika Muster'))
  })

  it('AUT-3816: adding is the primary card action only for the order customer', () => {
    mockList({ data: [{ ...request, openOrder }, { ...request, id: 'req-2', openOrder: { ...openOrder, requesterMatches: false } }] })
    mockMutations()
    renderPage()
    const [own, other] = screen.getAllByRole('button', { name: copy.attach })
    expect(own.className).toContain('bg-primary')
    expect(other.className).not.toContain('bg-primary')
  })

  it('Cmd+K reschedule on a request with an open order sends the chosen slot, never attachToOrderId', async () => {
    mockList({ data: [{ ...request, openOrder }] })
    const { accept } = mockMutations()
    vi.mocked(freeSlotsApi.useWorkshopFreeSlots).mockReturnValue({
      data: {
        timezone: 'Europe/Vienna',
        slots: [{ bayId: 'bay-2', bayName: 'Bay 2', startAt: '2026-12-11T09:00:00.000Z', endAt: '2026-12-11T10:00:00.000Z' }],
      },
      isError: false,
    } as unknown as ReturnType<typeof freeSlotsApi.useWorkshopFreeSlots>)
    renderPage('/workshop/booking-requests?action=bookingRequest.reschedule.req1')
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain(copy.rescheduleTitle)
    fireEvent.click(within(await screen.findByTestId('booking-request-slots')).getByRole('radio'))
    fireEvent.click(within(dialog).getByRole('button', { name: copy.rescheduleConfirm }))
    await waitFor(() => expect(accept).toHaveBeenCalledTimes(1))
    const sent = accept.mock.calls[0]?.[0] as { data: Record<string, unknown> }
    expect(sent.data).toMatchObject({ bayId: 'bay-2', scheduledStartAt: '2026-12-11T09:00:00.000Z' })
    expect(sent.data).not.toHaveProperty('attachToOrderId')
  })

  it('offers "open order" in the toast of a VEHICLE_HAS_ACTIVE_ORDER 409 and opens that order', async () => {
    mockList({ data: [request] })
    const conflict = Object.assign(new Error('x'), {
      status: 409,
      data: { code: 'VEHICLE_HAS_ACTIVE_ORDER', orderId: 'order-9', orderNumber: 'WO-2026-0010' },
    })
    mockMutations(vi.fn().mockRejectedValue(conflict))
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/workshop/booking-requests']}>
          <Routes>
            <Route path="/workshop/booking-requests" element={<BookingRequestsPage />} />
            <Route path="/workshop/orders/:id" element={<p>order-detail</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: copy.accept }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: copy.acceptConfirm }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    const options = vi.mocked(toast.error).mock.calls[0]?.[1] as { action: { label: string; onClick: () => void } }
    expect(options.action.label).toBe(copy.openOrderAction)
    options.action.onClick()
    expect(await screen.findByText('order-detail')).toBeTruthy()
  })

  it('AUT-1888: keeps reject locked until a reason is chosen, then sends reason and trimmed note and shows the preview', async () => {
    mockList({ data: [request] })
    const { reject } = mockMutations()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.reject }))
    const dialog = screen.getByRole('dialog')
    const confirm = within(dialog).getByRole('button', { name: copy.rejectConfirm }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    expect(within(dialog).queryByTestId('booking-reject-preview')).toBeNull()

    fireEvent.click(within(dialog).getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: copy.reasons.CONTACT_US }))
    expect(confirm.disabled).toBe(false)
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '  Bitte melden.  ' } })
    const preview = within(dialog).getByTestId('booking-reject-preview')
    expect(preview.textContent).toContain(copy.previewReasons.CONTACT_US)
    expect(preview.textContent).toContain('Bitte melden.')
    fireEvent.click(confirm)
    await waitFor(() =>
      expect(reject).toHaveBeenCalledWith({ id: 'req-1', reason: 'CONTACT_US', note: 'Bitte melden.' }),
    )
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(copy.rejected))
  })

  it('AUT-1888: requires a note for the reason other', async () => {
    mockList({ data: [request] })
    mockMutations()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: copy.reject }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: copy.reasons.OTHER }))
    const confirm = within(dialog).getByRole('button', { name: copy.rejectConfirm }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '   ' } })
    expect(confirm.disabled).toBe(true)
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Nur mit Reifen' } })
    expect(confirm.disabled).toBe(false)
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

describe('BookingRequestsPage done tab (AUT-1891)', () => {
  const done = (patch: Partial<BookingRequestHistoryItem>): BookingRequestHistoryItem => ({
    id: 'h-1',
    customerName: 'Lena Huber-Schmid',
    email: 'lena@example.com',
    plate: 'W 777 LH',
    vehicleLabel: null,
    appointmentTypeName: 'Service',
    slotStartAt: '2026-12-11T09:00:00.000Z',
    requestedStartAt: null,
    status: 'REJECTED',
    reason: 'NO_CAPACITY',
    decidedAt: '2026-12-09T08:00:00.000Z',
    orderId: null,
    orderNumber: null,
    attached: false,
    decidedByName: 'Anna Berger',
    retentionHold: false,
    anonymized: false,
    ...patch,
  })

  function mockHistory(state: {
    items?: BookingRequestHistoryItem[]
    isError?: boolean
    hasNextPage?: boolean
    expiredThisWeek?: number
  }) {
    const fetchNextPage = vi.fn()
    vi.mocked(onlineBookingApi.useBookingRequestHistory).mockReturnValue({
      data: state.isError
        ? undefined
        : { pages: [{ items: state.items ?? [], nextCursor: null, expiredThisWeek: state.expiredThisWeek ?? 0 }] },
      isError: state.isError ?? false,
      hasNextPage: state.hasNextPage ?? false,
      isFetchingNextPage: false,
      fetchNextPage,
    } as unknown as ReturnType<typeof onlineBookingApi.useBookingRequestHistory>)
    return fetchNextPage
  }

  beforeEach(() => {
    accessRole.current = 'OWNER'
    mockList({ data: [] })
    mockMutations()
  })
  afterEach(() => {
    cleanup()
    bookingSwitch.on = true
  })

  it('AUT-3782: WHEN online booking is off THEN only the history shows and the Sperrvermerk still works', () => {
    bookingSwitch.on = false
    const { hold } = mockMutations()
    mockHistory({ items: [done({ id: 'h-2' })] })
    renderPage('/workshop/booking-requests')
    expect(screen.queryByRole('tab', { name: copy.tabOpen })).toBeNull()
    expect(onlineBookingApi.useBookingRequests).toHaveBeenLastCalledWith({ enabled: false })
    fireEvent.click(screen.getByRole('button', { name: copy.holdAdd }))
    expect(hold.mock.calls.map(([input]) => input)).toEqual([{ id: 'h-2', hold: true }])
  })

  it('shows status, reason, decision date and the order link of done requests', () => {
    mockHistory({
      items: [
        done({}),
        done({ id: 'h-2', status: 'ACCEPTED', reason: null, orderId: 'order-9', orderNumber: 'WO-9' }),
        done({ id: 'h-3', status: 'EXPIRED', reason: 'EXPIRED' }),
      ],
      expiredThisWeek: 1,
    })
    renderPage('/workshop/booking-requests?tab=done')
    const cards = screen.getAllByTestId('booking-request-history-card')
    expect(cards).toHaveLength(3)
    expect(cards[0]?.textContent).toContain('Lena Huber-Schmid')
    expect(cards[0]?.textContent).toContain(copy.reasons.NO_CAPACITY)
    const link = within(cards[1] as HTMLElement).getByRole('link')
    expect(link.getAttribute('href')).toBe('/workshop/orders/order-9')
    expect(cards[2]?.textContent).toContain(copy.reasons.EXPIRED)
    expect(screen.getByTestId('booking-requests-expired-week').textContent).toContain('1')
  })

  it('AUT-3782: an anonymised row shows as anonymised without a hold button; others set and lift the Sperrvermerk', () => {
    const { hold } = mockMutations()
    mockHistory({
      items: [
        done({ anonymized: true, customerName: 'Anonymisiert', plate: '' }),
        done({ id: 'h-2' }),
        done({ id: 'h-3', retentionHold: true }),
      ],
    })
    renderPage('/workshop/booking-requests?tab=done')
    const [gone, open, held] = screen.getAllByTestId('booking-request-history-card') as HTMLElement[]
    expect(within(gone!).getByText(copy.anonymized)).toBeTruthy()
    expect(within(gone!).queryByRole('button')).toBeNull()
    fireEvent.click(within(open!).getByRole('button', { name: copy.holdAdd }))
    expect(within(held!).getByText(copy.holdBadge)).toBeTruthy()
    fireEvent.click(within(held!).getByRole('button', { name: copy.holdLift }))
    expect(hold.mock.calls.map(([input]) => input)).toEqual([
      { id: 'h-2', hold: true },
      { id: 'h-3', hold: false },
    ])
  })

  it('AUT-2713: an attached request shows the released wish slot and the order link, an accepted one keeps "Termin"', () => {
    mockHistory({
      items: [
        done({ id: 'h-2', status: 'ACCEPTED', reason: null, orderId: 'order-9', orderNumber: 'WO-9', attached: true }),
        done({ id: 'h-4', status: 'ACCEPTED', reason: null, orderId: 'order-8', orderNumber: 'WO-8' }),
      ],
    })
    renderPage('/workshop/booking-requests?tab=done')
    const [attached, accepted] = screen.getAllByTestId('booking-request-history-card')
    expect(within(attached as HTMLElement).getByText(copy.slotReleased)).toBeTruthy()
    expect(within(attached as HTMLElement).queryByText(copy.slot)).toBeNull()
    expect(within(attached as HTMLElement).getByRole('link').getAttribute('href')).toBe('/workshop/orders/order-9')
    expect(within(accepted as HTMLElement).getByText(copy.slot)).toBeTruthy()
    expect(within(accepted as HTMLElement).queryByText(copy.slotReleased)).toBeNull()
  })

  it('AUT-3791: names the requested slot only on a request that was booked with another time', () => {
    mockHistory({
      items: [
        done({ id: 'h-5', status: 'ACCEPTED', reason: null, requestedStartAt: '2026-12-10T08:00:00.000Z' }),
        done({ id: 'h-6', status: 'ACCEPTED', reason: null }),
      ],
    })
    renderPage('/workshop/booking-requests?tab=done')
    const [moved, kept] = screen.getAllByTestId('booking-request-history-card')
    expect(within(moved as HTMLElement).getByText(copy.slotRequested)).toBeTruthy()
    expect(moved?.textContent).toContain(formatDateTime('2026-12-10T08:00:00.000Z'))
    expect(moved?.textContent).toContain(formatDateTime('2026-12-11T09:00:00.000Z'))
    expect(within(kept as HTMLElement).queryByText(copy.slotRequested)).toBeNull()
  })

  it('shows who decided, or only the time for a lapsed hold (AUT-1892)', () => {
    mockHistory({
      items: [done({}), done({ id: 'h-3', status: 'EXPIRED', reason: 'EXPIRED', decidedByName: null })],
    })
    renderPage('/workshop/booking-requests?tab=done')
    const decided = screen.getAllByTestId('booking-request-decided')
    expect(decided[0]?.textContent).toContain('von Anna Berger, ')
    expect(decided[1]?.textContent).not.toContain('von ')
  })

  it('hides the expired counter when nothing expired this week', () => {
    mockHistory({ items: [done({})], expiredThisWeek: 0 })
    renderPage('/workshop/booking-requests?tab=done')
    expect(screen.getAllByTestId('booking-request-history-card')).toHaveLength(1)
    expect(screen.queryByTestId('booking-requests-expired-week')).toBeNull()
  })

  it('passes the search from the URL to the history query', () => {
    mockHistory({ items: [] })
    renderPage('/workshop/booking-requests?tab=done&q=W777')
    expect(onlineBookingApi.useBookingRequestHistory).toHaveBeenCalledWith('W777')
    expect(screen.getByText(copy.historyNoMatch).textContent).toBe(copy.historyNoMatch)
  })

  it('shows the empty state, the error state and loads more pages', () => {
    mockHistory({ items: [] })
    const first = renderPage('/workshop/booking-requests?tab=done')
    expect(screen.getByText(copy.historyEmpty).textContent).toBe(copy.historyEmpty)
    first.unmount()

    mockHistory({ isError: true })
    const second = renderPage('/workshop/booking-requests?tab=done')
    expect(screen.getByRole('alert').textContent).toContain(copy.loadFailed)
    second.unmount()

    const fetchNextPage = mockHistory({ items: [done({})], hasNextPage: true })
    renderPage('/workshop/booking-requests?tab=done')
    fireEvent.click(screen.getByRole('button', { name: 'Weitere laden' }))
    expect(fetchNextPage).toHaveBeenCalledTimes(1)
  })
})
