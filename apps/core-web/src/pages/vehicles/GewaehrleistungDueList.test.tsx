import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import GewaehrleistungDueList from './GewaehrleistungDueList'
import deCommon from '../../../../../locales/de/common.json'
import deVehicles from '../../../../../locales/de/vehicles.json'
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

  it('shows the load error with a retry and no empty state when the list fails', () => {
    const refetch = vi.fn()
    vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue({
      infinite: false,
      rows: [],
      isLoading: false,
      isError: true,
      hasUsableData: false,
      refetch,
    } as unknown as ReturnType<typeof dueListApi.useGewaehrleistungDueListState>)

    render(
      <MemoryRouter initialEntries={['/vehicles/gewaehrleistung-due']}>
        <GewaehrleistungDueList />
      </MemoryRouter>,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(deCommon.dataTable.loading.loadFailed)
    expect(screen.queryByText(deVehicles.gewaehrleistungDue.empty)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.loading.retry }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })
})
