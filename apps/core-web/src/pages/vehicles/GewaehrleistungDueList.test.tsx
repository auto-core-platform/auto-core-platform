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
      customer: { company_name: 'Example GmbH', first_name: '', last_name: '', phone: null },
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
    expect(screen.getByText('AB-0')).toBeInTheDocument()
    expect(screen.getAllByText('Example Car · 2020')[0]).toBeInTheDocument()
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

  it('names plate-less rows by make and model so links stay distinguishable', () => {
    const base = {
      handed_over_at: '2026-08-01T00:00:00.000Z',
      gewaehrleistung_ends_on: '2026-10-15',
      presumption_ends_on: null,
      customer: { company_name: 'Example GmbH', first_name: '', last_name: '', phone: null },
    }
    const rows = [
      { ...base, id: 'a', vehicle: { id: 'v-a', plate: null, make: 'Peugeot', model: '3008', year: 2019 } },
      { ...base, id: 'b', vehicle: { id: 'v-b', plate: null, make: 'Opel', model: 'Astra', year: 2018 } },
    ]
    vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue({
      infinite: false,
      rows,
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof dueListApi.useGewaehrleistungDueListState>)

    render(
      <MemoryRouter initialEntries={['/vehicles/gewaehrleistung-due']}>
        <GewaehrleistungDueList />
      </MemoryRouter>,
    )

    expect(screen.getAllByRole('link', { name: 'Fahrzeug k. A. Peugeot 3008 · 2019' }).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('link', { name: 'Fahrzeug k. A. Opel Astra · 2018' }).length).toBeGreaterThan(0)
  })
})
