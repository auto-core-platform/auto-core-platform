import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { loanerReturnBookingKeys } from '@/api/loaner-return-booking'
import { LoanerHandOverDialog } from './LoanerHandOverDialog'
import { LoanerReturnDialog } from './LoanerReturnDialog'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => accessForRole('ADMIN') }))

// 16:00 UTC is 17:00 in Vienna (winter).
const booking = {
  id: 'b1',
  loanerVehicleId: 'lv1',
  plannedFrom: '2026-12-19T07:00:00.000Z',
  plannedTo: '2026-12-21T16:00:00.000Z',
  odometerOut: 10000,
  fuelOut: 100,
  damageNotesOut: null,
  customer: { id: 'c1', firstName: 'Gerhard', lastName: 'Moser', companyName: null },
  loanerVehicle: { id: 'lv1', displayName: 'Polo Ersatz', vehicle: { make: 'VW', model: 'Polo', plate: 'W-ERS1UA' } },
}
const HEADLINE = 'W-ERS1UA · VW Polo · Gerhard Moser · bis 21.12.2026, 17:00'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function mockApi({ bookingStatus = 200, damages = [] as unknown[] } = {}) {
  vi.mocked(fetchWithAuth).mockImplementation(async (input) => {
    const url = String(input).split('?')[0]
    if (url.endsWith('/loaner-bookings/b1')) return json(bookingStatus === 200 ? booking : { message: 'nope' }, bookingStatus)
    if (url.endsWith('/lv1/damages')) return json({ data: damages })
    return json({ data: [] })
  })
}

function renderWithClient(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
  return client
}

describe('Loaner dialog headline (AUT-4000)', () => {
  // Braces: a returned mock would run as the teardown hook and wait for the never-answered read below.
  beforeEach(() => {
    vi.mocked(fetchWithAuth).mockReset()
  })

  it('return from the work order (id only) names the car and customer and shows hand-over values, driven km and known damages', async () => {
    mockApi({ damages: [{ id: 'd1', zone: 'LEFT', note: 'Kratzer', hasPhoto: false, createdAt: '2026-11-01T08:00:00.000Z' }] })
    renderWithClient(<LoanerReturnDialog booking={{ id: 'b1' }} onClose={vi.fn()} />)

    expect(await screen.findByTestId('loaner-booking-headline')).toHaveTextContent(HEADLINE)
    expect(screen.getByTestId('loaner-handover-summary')).toHaveTextContent('10.000 km · 100 %')
    expect(await screen.findByText(/Kratzer/)).toBeInTheDocument()
    fireEvent.change(document.getElementById('return-odometer') as HTMLInputElement, { target: { value: '10250' } })
    expect(screen.getByTestId('loaner-return-diff')).toHaveTextContent('Gefahren: 250 km')
  })

  it('return still opens when the booking cannot be loaded, without a headline', async () => {
    mockApi({ bookingStatus: 500 })
    renderWithClient(<LoanerReturnDialog booking={{ id: 'b1' }} onClose={vi.fn()} />)

    expect(await screen.findByRole('dialog', { name: 'Rückgabe protokollieren' })).toBeInTheDocument()
    expect(screen.queryByTestId('loaner-booking-headline')).toBeNull()
  })

  it('keeps the dialog and the input when the failed booking read runs again', async () => {
    mockApi({ bookingStatus: 500 })
    const client = renderWithClient(<LoanerReturnDialog booking={{ id: 'b1' }} onClose={vi.fn()} />)
    await screen.findByRole('dialog', { name: 'Rückgabe protokollieren' })
    fireEvent.change(document.getElementById('return-odometer') as HTMLInputElement, { target: { value: '10250' } })

    const returnRead = () => client.getQueryState(loanerReturnBookingKeys.detail('b1'))

    // Coming back to the tab does not read again.
    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })
    expect(returnRead()?.fetchStatus).toBe('idle')

    // A booking change elsewhere does; the query is pending again while that read is open.
    vi.mocked(fetchWithAuth).mockImplementation(() => new Promise<Response>(() => {}))
    act(() => void client.invalidateQueries({ queryKey: ['loaner'] }))
    await waitFor(() => expect(returnRead()).toMatchObject({ status: 'pending', fetchStatus: 'fetching' }))

    expect(screen.getByRole('dialog', { name: 'Rückgabe protokollieren' })).toBeInTheDocument()
    expect(document.getElementById('return-odometer')).toHaveValue('10250')
    focusManager.setFocused(undefined)
  })

  it('hand-over from the work order names the car, customer and period', async () => {
    mockApi()
    renderWithClient(
      <LoanerHandOverDialog booking={{ id: 'b1', loanerVehicleId: 'lv1', plannedFrom: booking.plannedFrom, plannedTo: booking.plannedTo }} onClose={vi.fn()} />,
    )

    expect(await screen.findByTestId('loaner-booking-headline')).toHaveTextContent(HEADLINE)
  })

  it('takes the headline from a complete booking without reading it again (loaner page)', async () => {
    mockApi()
    renderWithClient(<LoanerReturnDialog booking={booking as never} onClose={vi.fn()} />)

    expect(screen.getByTestId('loaner-booking-headline')).toHaveTextContent(HEADLINE)
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    expect(vi.mocked(fetchWithAuth).mock.calls.some(([url]) => String(url).endsWith('/loaner-bookings/b1'))).toBe(false)
  })
})
