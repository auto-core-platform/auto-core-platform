import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import * as vehicleStockApi from '@/api/vehicle-stock'
import { GewaehrleistungDueDashboardWidget } from './GewaehrleistungDueDashboardWidget'

vi.mock('@/api/vehicle-stock')

function LocationProbe() {
  const location = useLocation()
  return <span data-testid="location">{location.pathname}{location.search}</span>
}

function mockList(value: object) {
  vi.mocked(vehicleStockApi.useGewaehrleistungDueList).mockReturnValue(
    value as unknown as ReturnType<typeof vehicleStockApi.useGewaehrleistungDueList>,
  )
}

describe('GewaehrleistungDueDashboardWidget', () => {
  it('WHEN the count is loading THEN a Skeleton is shown, not 0', async () => {
    mockList({ data: undefined, isLoading: true })
    const { container } = render(<MemoryRouter><GewaehrleistungDueDashboardWidget /></MemoryRouter>)

    await screen.findByText(/^Gewährleistung endet$|^Warranty ends$/)
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
    expect(screen.queryByText('0')).toBeNull()
  })

  it('WHEN loaded THEN the total of the list is shown and the card opens the list with the same window', async () => {
    mockList({ data: { data: [], meta: { total: 7 } }, isLoading: false })
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <GewaehrleistungDueDashboardWidget />
        <LocationProbe />
      </MemoryRouter>,
    )

    expect(await screen.findAllByText('7')).toHaveLength(3)
    expect(vehicleStockApi.useGewaehrleistungDueList).toHaveBeenCalledWith(60, 'ACTIVE', { cardTimeout: true })
    const link = screen.getByRole('link', { name: /Gewährleistung endet in 60 Tagen/ })
    expect(link).toHaveAttribute('href', '/vehicles/gewaehrleistung-due?days=60')
    fireEvent.click(link)
    expect(screen.getByTestId('location')).toHaveTextContent('/vehicles/gewaehrleistung-due?days=60')
  })

  it('WHEN the count fails THEN an error with a retry button outside the link is shown, never 0', async () => {
    const refetch = vi.fn()
    mockList({ data: undefined, isLoading: false, isError: true, refetch })
    render(<MemoryRouter><GewaehrleistungDueDashboardWidget /></MemoryRouter>)

    const [retry, ...others] = await screen.findAllByRole('button')
    expect(others).toHaveLength(2)
    expect(retry.closest('a')).toBeNull()
    expect(screen.queryByText('0')).toBeNull()
    fireEvent.click(retry)
    expect(refetch).toHaveBeenCalledTimes(1)
  })
})
