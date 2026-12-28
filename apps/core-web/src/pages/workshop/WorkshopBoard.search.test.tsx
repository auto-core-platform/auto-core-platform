import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'
import WorkshopBoard from './WorkshopBoard'
import * as workshopApi from '@/api/workshop'
import { fetchWithAuth } from '@/api/client'
import { deWorkshop } from '@/test/de-workshop'
import enWorkshop from '../../../../../locales/en/workshop.json'
import { formatLocalDateInZone } from '@/lib/format/timezone'

const accessMock = vi.hoisted(() => ({ current: null as unknown as Access }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessMock.current }))
vi.mock('@/api/workshop')
vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const search = deWorkshop.board.search

function boardOrder(id: string, orderNumber: string, lastName: string, plate: string, extra = {}) {
  return {
    id,
    orderNumber,
    status: 'INTAKE',
    customer: { id: `c-${id}`, type: 'PRIVATE', firstName: 'Anna', lastName, companyName: null },
    vehicle: { id: `v-${id}`, make: 'Renault', model: 'Clio', year: 2021, plate },
    mechanicId: null,
    bayId: null,
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    createdAt: '2026-04-27T00:00:00.000Z',
    updatedAt: '2026-04-27T00:00:00.000Z',
    ...extra,
  }
}

const ORDERS = [
  boardOrder('o1', 'WO-2026-0001', 'Mustermann', 'W-12345AB'),
  boardOrder('o4', 'WO-2026-0004', 'Pichler', 'W-90UA', { partsStatus: 'WAITING' }),
  boardOrder('o7', 'WO-2026-0007', 'Huber', 'S-77XY', {
    scheduledStartAt: '2020-01-01T08:00:00.000Z',
    scheduledEndAt: '2020-01-01T10:00:00.000Z',
  }),
]

const completed = (id: string, orderNumber: string, lastName: string, plate: string) => ({
  id,
  orderNumber,
  customer: { id: `c-${id}`, type: 'PRIVATE', firstName: 'Eva', lastName, companyName: null },
  vehicle: { id: `v-${id}`, make: 'VW', model: 'Golf', year: 2020, plate },
  completedAt: '2026-04-27T10:00:00.000Z',
})

const COMPLETED = [
  completed('d1', 'WO-2026-0011', 'Gruber', 'W-911PS'),
  completed('d2', 'WO-2026-0012', 'Wagner', 'G-500AA'),
]

/** Two days after the clock the board uses, so it is always a later day. */
const LATER = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)
const LATER_DAY = formatLocalDateInZone(LATER, 'Europe/Vienna')

/** The day after `LATER`. */
const EVEN_LATER = new Date(LATER.getTime() + 24 * 60 * 60 * 1000)

const plannedOnLabel = (start: Date) => {
  const day = formatLocalDateInZone(start, 'Europe/Vienna')
  return search.plannedOn.replace('{{date}}', `${day.slice(8, 10)}.${day.slice(5, 7)}.`)
}
const plannedOnLink = () => screen.queryByRole('link', { name: /geplant/ })

const listed = (plate: string, start = LATER) => ({
  order_number: 'WO-2026-0020',
  scheduled_start_at: start.toISOString(),
  customer: { first_name: 'Max', last_name: 'Later', company_name: null },
  vehicle: { plate },
})

const respond = (data: unknown[], ok = true) =>
  vi.mocked(fetchWithAuth).mockResolvedValue({ ok, json: async () => ({ data }) } as Response)

const completedCard = (id: string) => screen.queryByTestId(`board-completed-card-${id}`)
const resultLine = () => screen.getByTestId('board-search-result')
const allOrdersLink = () => screen.queryByRole('link', { name: search.searchAll })

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="location">{location.search}</output>
}

function renderBoard(initialEntry = '/workshop/board') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <WorkshopBoard />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { ...view, client }
}

/** Waits until the later-day lookup has answered, so "no link" is read from the settled state. */
const laterDayLookupSettled = (client: QueryClient, status: 'success' | 'error') =>
  vi.waitFor(() => {
    const lookup = client.getQueryCache().find({ queryKey: ['workshop', 'board-later-day'], exact: false })
    expect(lookup?.state).toMatchObject({ status, fetchStatus: 'idle' })
  })

const card = (id: string) => screen.getByTestId(`board-card-match-${id}`)
const searchBox = () => screen.getByRole('searchbox', { name: search.label })

describe('WorkshopBoard search and filters', () => {
  beforeEach(() => {
    window.localStorage.clear()
    accessMock.current = accessForRole('OWNER')
    vi.mocked(fetchWithAuth).mockReset()
    respond([])
    ;(workshopApi.useWorkshopResources as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { mechanics: [{ id: 'mech-1', name: 'EmployeeMech' }], bays: [{ id: 'bay-1', name: 'Bay 1' }] },
      isLoading: false,
    })
    ;(workshopApi.useBoardActive as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { data: ORDERS, completed: COMPLETED },
      isLoading: false,
    })
    ;(workshopApi.useAssignBoard as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutateAsync: vi.fn() })
    ;(workshopApi.workshopKeys as unknown as { boardActive: () => readonly string[] }).boardActive =
      () => ['workshop', 'board', 'active']
  })

  afterEach(() => cleanup())

  it('shows every card undimmed and no result line without a search', () => {
    renderBoard()
    for (const id of ['o1', 'o4', 'o7']) expect(card(id)).not.toHaveAttribute('data-search-match')
    expect(screen.getByTestId('board-search-result')).toBeEmptyDOMElement()
  })

  it('restores the search from ?q= and the view from ?view= on load', () => {
    renderBoard('/workshop/board?q=pichler&view=bay')
    expect(searchBox()).toHaveValue('pichler')
    expect(card('o4')).toHaveAttribute('data-search-match', 'true')
    for (const id of ['o1', 'o7']) expect(screen.queryByTestId(`board-card-match-${id}`)).toBeNull()
    expect(screen.getByTestId('board-column-bay-1')).toBeInTheDocument()
    expect(screen.queryByTestId('board-column-mech-1')).toBeNull()
  })

  it('writes the view to the URL when toggled and prefers ?view= over localStorage', () => {
    window.localStorage.setItem('workshop-board-view-mode', 'bay')
    renderBoard('/workshop/board?view=mechanic')
    expect(screen.getByTestId('board-column-mech-1')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: deWorkshop.board.viewMode.byBay }))
    expect(screen.getByTestId('location')).toHaveTextContent('view=bay')
    expect(screen.getByTestId('board-column-bay-1')).toBeInTheDocument()
  })

  it('writes the resolved view into a link without ?view= so back keeps it', () => {
    window.localStorage.setItem('workshop-board-view-mode', 'bay')
    renderBoard('/workshop/board?q=pichler')
    expect(screen.getByTestId('location')).toHaveTextContent('view=bay')
    expect(screen.getByTestId('location')).toHaveTextContent('q=pichler')
  })

  it('falls back to localStorage when ?view= is missing or invalid', () => {
    window.localStorage.setItem('workshop-board-view-mode', 'bay')
    renderBoard('/workshop/board?view=nonsense')
    expect(screen.getByTestId('board-column-bay-1')).toBeInTheDocument()
  })

  it('finds a ready-for-pickup car, says so next to the count and hides the other finished cards', () => {
    renderBoard('/workshop/board?q=W-911PS')
    expect(completedCard('d1')).toBeInTheDocument()
    expect(completedCard('d2')).toBeNull()
    expect(screen.getByTestId('board-completed-count')).toHaveTextContent('1')
    expect(resultLine()).toHaveTextContent(`1 Treffer · ${search.ready}`)
    expect(allOrdersLink()).toBeNull()
  })

  it('counts open and ready matches together and names the ready ones', () => {
    renderBoard('/workshop/board?q=WO-2026-00')
    expect(resultLine()).toHaveTextContent('5 Treffer · 2 abholbereit')
  })

  it('shows no ready state for an open-only match and an empty ready column', () => {
    renderBoard('/workshop/board?q=pichler')
    expect(resultLine()).toHaveTextContent(/^1 Treffer$/)
    const column = screen.getByTestId('board-column-completed')
    expect(within(column).getByText(deWorkshop.board.emptyColumn)).toBeInTheDocument()
  })

  it('hides every finished card under the parts-waiting filter', () => {
    renderBoard('/workshop/board?parts=waiting')
    expect(completedCard('d1')).toBeNull()
    expect(completedCard('d2')).toBeNull()
  })

  it('offers the search over all orders when nothing matches', async () => {
    const { client } = renderBoard('/workshop/board?q=W%20999%20ZZ')
    expect(resultLine()).toHaveTextContent(search.noMatches)
    expect(allOrdersLink()).toHaveAttribute('href', '/workshop/orders?search=W+999+ZZ&filter_status=all')
    await laterDayLookupSettled(client, 'success')
    expect(plannedOnLink()).toBeNull()
  })

  it('links to the later day of a car that is planned after the board day', async () => {
    respond([listed('W-10111T')])
    renderBoard('/workshop/board?q=w10111t')
    const label = search.plannedOn.replace('{{date}}', `${LATER_DAY.slice(8, 10)}.${LATER_DAY.slice(5, 7)}.`)
    const link = await screen.findByRole('link', { name: label })
    expect(link.getAttribute('href')).toContain(`date=${LATER_DAY}`)
    expect(link.getAttribute('href')).toContain('q=w10111t')
    const url = vi.mocked(fetchWithAuth).mock.calls[0][0] as string
    expect(url).toMatch(/^\/api\/workshop\/orders\?search=w10111t&statuses=SCHEDULED&scheduledFrom=/)
  })

  it('ignores a server hit the board search would not find on that day', async () => {
    // The server also hits VIN, make or parts: the earlier hit is another car.
    respond([listed('L-1AB'), listed('W-10111T', EVEN_LATER)])
    renderBoard('/workshop/board?q=w10111t')
    expect(await screen.findByRole('link', { name: plannedOnLabel(EVEN_LATER) })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: plannedOnLabel(LATER) })).toBeNull()
  })

  it('keeps the all-orders link when the later-day lookup fails', async () => {
    respond([listed('W-10111T')], false)
    const { client } = renderBoard('/workshop/board?q=w10111t')
    await laterDayLookupSettled(client, 'error')
    expect(plannedOnLink()).toBeNull()
    expect(allOrdersLink()).toBeInTheDocument()
  })

  it('offers no order search without workshop.order.read and asks the API nothing', async () => {
    const owner = accessForRole('OWNER')
    accessMock.current = { ...owner, permissions: new Set([...owner.permissions].filter((p) => p !== 'workshop.order.read')) }
    renderBoard('/workshop/board?q=w10111t')
    expect(resultLine()).toHaveTextContent(search.noMatches)
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(allOrdersLink()).toBeNull()
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  const button = (label: string, count: number) => screen.getByRole('button', { name: `${label} ${count}` })

  it('shows four counted buttons and writes each filter to the URL', () => {
    renderBoard('/workshop/board?view=bay')
    button(search.dueToday, 0)
    button(search.customerWaiting, 0)
    button(search.partsWaiting, 1)
    const late = button(search.overdue, 1)
    fireEvent.click(late)
    expect(screen.getByTestId('location')).toHaveTextContent('overdue=1')
    expect(resultLine()).toHaveTextContent(/^1 Treffer$/)
    fireEvent.click(button(search.dueToday, 0))
    expect(screen.getByTestId('location')).toHaveTextContent('due=today')
    expect(resultLine()).toHaveTextContent(search.noMatches)
    fireEvent.click(screen.getByRole('button', { name: search.clear }))
    expect(screen.getByTestId('location')).toHaveTextContent(/^\?view=bay$/)
  })

  it('restores due today and customer from the URL', () => {
    renderBoard('/workshop/board?due=today&customer=waiting')
    expect(button(search.dueToday, 0)).toHaveAttribute('aria-pressed', 'true')
    expect(button(search.customerWaiting, 0)).toHaveAttribute('aria-pressed', 'true')
  })

  it.each(['bay', 'status'])('offers and applies the mechanic picker in the %s view', (view) => {
    renderBoard(`/workshop/board?view=${view}&mechanic=mech-1`)
    expect(screen.getByRole('combobox', { name: search.mechanic })).toHaveTextContent('EmployeeMech')
    expect(resultLine()).toHaveTextContent(search.noMatches)
  })

  it('has no mechanic picker in the mechanic view and does not filter by it there', () => {
    renderBoard('/workshop/board?view=mechanic&mechanic=mech-1')
    expect(screen.queryByRole('combobox', { name: search.mechanic })).toBeNull()
    expect(resultLine()).toBeEmptyDOMElement()
  })

  it('ignores an unknown mechanic in the URL', () => {
    renderBoard('/workshop/board?view=bay&mechanic=gone')
    expect(screen.getByRole('combobox', { name: search.mechanic })).toHaveTextContent(search.allMechanics)
    expect(resultLine()).toBeEmptyDOMElement()
  })

  it('labels the filters in English and German', () => {
    const labels = ({ dueToday, overdue, partsWaiting, customerWaiting, mechanic, allMechanics }: typeof search) =>
      [dueToday, overdue, partsWaiting, customerWaiting, mechanic, allMechanics]
    expect(labels(search)).toEqual(['Heute fällig', 'Verspätet', 'Teile', 'Kunde', 'Mechaniker', 'Alle Mechaniker'])
    expect(labels(enWorkshop.board.search)).toEqual(['Due today', 'Late', 'Parts', 'Customer', 'Mechanic', 'All mechanics'])
  })
})
