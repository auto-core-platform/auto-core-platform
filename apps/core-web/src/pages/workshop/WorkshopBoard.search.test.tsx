import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'
import WorkshopBoard from './WorkshopBoard'
import * as workshopApi from '@/api/workshop'
import { deWorkshop } from '@/test/de-workshop'

const accessMock = vi.hoisted(() => ({ current: null as unknown as Access }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessMock.current }))
vi.mock('@/api/workshop')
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

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="location">{location.search}</output>
}

function renderBoard(initialEntry = '/workshop/board') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <WorkshopBoard />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const card = (id: string) => screen.getByTestId(`board-card-match-${id}`)
const searchBox = () => screen.getByRole('searchbox', { name: search.label })

describe('WorkshopBoard search and filters', () => {
  beforeEach(() => {
    window.localStorage.clear()
    accessMock.current = accessForRole('OWNER')
    ;(workshopApi.useWorkshopResources as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { mechanics: [{ id: 'mech-1', name: 'EmployeeMech' }], bays: [{ id: 'bay-1', name: 'Bay 1' }] },
      isLoading: false,
    })
    ;(workshopApi.useBoardActive as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { data: ORDERS },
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

  it.each(['W-90UA', 'w90ua', 'W 90 UA', 'Pichler', '0004'])(
    'WHEN "%s" is typed THEN only WO-2026-0004 is highlighted and the others are dimmed',
    (query) => {
      renderBoard()
      fireEvent.change(searchBox(), { target: { value: query } })
      expect(card('o4')).toHaveAttribute('data-search-match', 'true')
      expect(card('o1')).toHaveAttribute('data-search-match', 'false')
      expect(card('o7')).toHaveAttribute('data-search-match', 'false')
      expect(screen.getByTestId('board-search-result')).toHaveTextContent('1 Treffer')
      expect(screen.getByTestId('location')).toHaveTextContent(`q=${encodeURIComponent(query).replace(/%20/g, '+')}`)
    },
  )

  it('restores the search from ?q= and the view from ?view= on load', () => {
    renderBoard('/workshop/board?q=pichler&view=bay')
    expect(searchBox()).toHaveValue('pichler')
    expect(card('o4')).toHaveAttribute('data-search-match', 'true')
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

  it('filters parts waiting and overdue and combines them with the search', () => {
    renderBoard()
    fireEvent.click(screen.getByRole('button', { name: search.partsWaiting }))
    expect(card('o4')).toHaveAttribute('data-search-match', 'true')
    expect(card('o7')).toHaveAttribute('data-search-match', 'false')
    expect(screen.getByTestId('location')).toHaveTextContent('parts=waiting')

    fireEvent.click(screen.getByRole('button', { name: search.partsWaiting }))
    fireEvent.click(screen.getByRole('button', { name: search.overdue }))
    expect(card('o7')).toHaveAttribute('data-search-match', 'true')
    expect(card('o4')).toHaveAttribute('data-search-match', 'false')
    expect(screen.getByTestId('location')).toHaveTextContent('overdue=1')

    fireEvent.change(searchBox(), { target: { value: 'Pichler' } })
    expect(card('o7')).toHaveAttribute('data-search-match', 'false')
    expect(screen.getByTestId('board-search-result')).toHaveTextContent(search.noMatches)
  })

  it('shows the empty result and resets everything with the clear button', () => {
    renderBoard('/workshop/board?q=zzzz&parts=waiting&view=bay')
    expect(screen.getByTestId('board-search-result')).toHaveTextContent(search.noMatches)
    fireEvent.click(screen.getByRole('button', { name: search.clear }))
    expect(searchBox()).toHaveValue('')
    expect(screen.getByTestId('location')).toHaveTextContent('?view=bay')
    expect(within(screen.getByTestId('board-search')).queryByRole('button', { name: search.clear })).toBeNull()
    expect(card('o1')).not.toHaveAttribute('data-search-match')
  })
})
