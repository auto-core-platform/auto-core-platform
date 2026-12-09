import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import GewaehrleistungDueList from './GewaehrleistungDueList'
import * as dueListApi from '@/api/gewaehrleistung-due-list'

vi.mock('@/api/gewaehrleistung-due-list')

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('GewaehrleistungDueList', () => {
  it('resets pagination when the due window changes', async () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({
      id: `sale-${index}`,
      handed_over_at: '2026-08-01T00:00:00.000Z',
      gewaehrleistung_ends_on: '2026-10-15',
      presumption_ends_on: '2026-10-15',
      customer: { company_name: 'Example GmbH', first_name: '', last_name: '' },
      vehicle: { id: `vehicle-${index}`, plate: `AB-${index}`, make: 'Example', model: 'Car', year: 2020 },
    }))
    vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue({
      infinite: false,
      rows,
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof dueListApi.useGewaehrleistungDueListState>)

    render(
      <MemoryRouter initialEntries={['/vehicles/gewaehrleistung-due?page=3']}>
        <GewaehrleistungDueList />
      </MemoryRouter>,
    )

    expect(screen.getByText('3', { selector: 'span' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Zeitraum'), { target: { value: '60' } })

    await waitFor(() => expect(screen.getByText('1', { selector: 'span' })).toBeInTheDocument())
    expect(screen.getByText('AB-0 · 2020')).toBeInTheDocument()
  })

  it('uses the same Basisfrist and Vermutungsfrist terms as the vehicle card', () => {
    vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue({
      infinite: false,
      rows: [],
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof dueListApi.useGewaehrleistungDueListState>)

    render(
      <MemoryRouter initialEntries={['/vehicles/gewaehrleistung-due']}>
        <GewaehrleistungDueList />
      </MemoryRouter>,
    )

    expect(screen.getByText('Basisfrist bis')).toBeInTheDocument()
    expect(screen.getByText('Vermutungsfrist bis')).toBeInTheDocument()
    expect(screen.queryByText('Gewährleistung bis')).not.toBeInTheDocument()
  })
})

describe('GewaehrleistungDueList Restlaufzeit (AUT-1771)', () => {
  it('shows the Restlaufzeit, marks an expired Vermutungsfrist and the default sort', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-06T12:00:00Z') })
    const row = (id: string, ends: string, presumption: string) => ({
      id,
      handed_over_at: '2025-12-06T00:00:00.000Z',
      gewaehrleistung_ends_on: ends,
      presumption_ends_on: presumption,
      customer: { company_name: 'Example GmbH', first_name: '', last_name: '' },
      vehicle: { id: `v-${id}`, plate: `AB-${id}`, make: 'Example', model: 'Car', year: 2020 },
    })
    vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue({
      infinite: false,
      rows: [row('1', '2026-12-06', '2025-12-16'), row('2', '2027-01-20', '2027-06-01')],
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof dueListApi.useGewaehrleistungDueListState>)

    render(
      <MemoryRouter initialEntries={['/vehicles/gewaehrleistung-due']}>
        <GewaehrleistungDueList />
      </MemoryRouter>,
    )
    vi.useRealTimers()

    expect(screen.getByText('Restlaufzeit')).toBeInTheDocument()
    expect(screen.getByText('heute')).toBeInTheDocument()
    expect(screen.getByText('in 45 Tagen')).toBeInTheDocument()
    expect(screen.getAllByText('abgelaufen')).toHaveLength(1)
    expect(dueListApi.useGewaehrleistungDueListState).toHaveBeenCalledWith(
      30,
      expect.objectContaining({ sortField: 'warrantyEnds', sortDirection: 'asc' }),
    )
  })
})
