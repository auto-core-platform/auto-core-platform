import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import type { PlannerSearchHit, PlannerSearchResponse } from '@/api/workshop'
import { usePlannerBookingSearch } from '@/features/workshop/planner/usePlannerBookingSearch'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { PlannerBookingSearch } from './PlannerBookingSearch'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))

const january: PlannerSearchHit = {
  orderId: 'jan',
  orderNumber: 'W-10222T',
  scheduledStartAt: '2026-01-12T07:00:00.000Z',
  customerName: 'Lena Winkler',
  plate: 'W-10222T',
  vehicleName: 'Opel Astra',
  reportedIssue: 'Bremsen',
  onPlanner: true,
}
const finished: PlannerSearchHit = { ...january, orderId: 'done', reportedIssue: null, onPlanner: false }

const shown = plannerBooking('0001', '07:00', '08:00', { customer: { id: 'c1', displayName: 'Karl Meier' } })

function answer(body: Partial<PlannerSearchResponse>, status = 200) {
  vi.mocked(fetchWithAuth).mockImplementation(async () =>
    new Response(JSON.stringify({ visibleOrderIds: [], hits: [], hasMore: false, ...body }), { status }),
  )
}

function Harness() {
  const location = useLocation()
  const search = usePlannerBookingSearch({
    bookings: [shown],
    range: { from: '2026-03-08T23:00:00.000Z', to: '2026-03-15T23:00:00.000Z' },
    anchorDate: new URLSearchParams(location.search).get('date') ?? '2026-03-09',
    timezone: 'Europe/Vienna',
  })
  return (
    <>
      <PlannerBookingSearch search={search} timezone="Europe/Vienna" />
      <output data-testid="url">{`${location.pathname}${location.search}`}</output>
      <output data-testid="highlighted">{[...search.highlighted].join()}</output>
    </>
  )
}

function type(value: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/workshop/planner?date=2026-03-09&view=week']}>
        <Harness />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  fireEvent.change(screen.getByRole('searchbox', { name: 'Termine suchen' }), { target: { value } })
}

const status = () => screen.getByTestId('planner-booking-search-count')

describe('PlannerBookingSearch (AUT-4142)', () => {
  beforeEach(() => answer({}))
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('WHEN the appointment is in another week THEN it is listed and a click jumps to its day and card', async () => {
    answer({ hits: [january] })
    type('winkler')
    expect(status()).toHaveTextContent('Suche …')

    const list = await screen.findByTestId('planner-booking-search-hits')
    expect(status()).toHaveTextContent('1 Treffer')
    const link = within(list).getByRole('link', { name: /Mo\., 12\.01\..*08:00, Lena Winkler, W-10222T/ })
    expect(link).toHaveTextContent('Opel Astra · Bremsen')
    fireEvent.click(link)

    expect(screen.getByTestId('url')).toHaveTextContent('/workshop/planner?date=2026-01-12&view=week')
    expect(screen.getByTestId('highlighted')).toHaveTextContent('jan')
    expect(screen.queryByTestId('planner-booking-search-hits')).toBeNull()
  })

  it('WHEN a hit has no planner card THEN it opens the order', async () => {
    answer({ hits: [finished], hasMore: true })
    type('winkler')

    const list = await screen.findByTestId('planner-booking-search-hits')
    expect(list).toHaveTextContent('Weitere Treffer – genauer suchen')
    fireEvent.click(within(list).getByRole('link', { name: /öffnet Auftrag/ }))
    expect(screen.getByTestId('url')).toHaveTextContent('/workshop/orders/done')
  })

  it('WHEN the server matches a shown card by phone THEN it is highlighted and counted', async () => {
    answer({ visibleOrderIds: ['0001'] })
    type('0664 1234567')

    await waitFor(() => expect(screen.getByTestId('highlighted')).toHaveTextContent('0001'))
    expect(status()).toHaveTextContent('1 Treffer')
  })

  it('WHEN nothing matches anywhere THEN "Kein Treffer"', async () => {
    type('zzz')

    await waitFor(() => expect(status()).toHaveTextContent('Kein Treffer'))
    expect(screen.queryByTestId('planner-booking-search-hits')).toBeNull()
  })

  it('WHEN the search fails THEN it says that only the view was searched, not "Kein Treffer"', async () => {
    answer({}, 500)
    type('winkler')

    expect(await screen.findByText('Nur diese Ansicht durchsucht')).toBeInTheDocument()
    expect(screen.queryByText('Kein Treffer')).toBeNull()
  })

  it('WHEN Escape is pressed THEN the list closes and focusing the field opens it again', async () => {
    answer({ hits: [january] })
    type('winkler')
    await screen.findByTestId('planner-booking-search-hits')

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('planner-booking-search-hits')).toBeNull()

    fireEvent.focus(screen.getByRole('searchbox'))
    expect(screen.getByTestId('planner-booking-search-hits')).toBeInTheDocument()
  })
})
