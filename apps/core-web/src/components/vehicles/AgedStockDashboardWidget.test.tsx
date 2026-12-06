import { fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import * as vehicleStockApi from '@/api/vehicle-stock'
import { deVehicles } from '@/test/de-vehicles'
import { AgedStockDashboardWidget } from './AgedStockDashboardWidget'

vi.mock('@/api/vehicle-stock')

function CurrentLocation() {
  const location = useLocation()
  return <span data-testid="location">{location.pathname}{location.search}</span>
}

describe('AgedStockDashboardWidget', () => {
  it('shows aged vehicle count and basis, and opens the over-90 report filter', () => {
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({
      data: { summary: { over_90_count: 3, over_90_cost_basis: '45000.00' } },
      isLoading: false,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    const queryClient = new QueryClient()
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter><AgedStockDashboardWidget /><CurrentLocation /></MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByText('3')).toBeInTheDocument()
    expect(screen.getByText(/Kostenbasis €\s45\.000,00/)).toBeInTheDocument()
    const card = screen.getByText(deVehicles.dashboardWidgets.agedStockTitle).closest('[role="link"]')
    expect(card).toBeTruthy()
    fireEvent.click(card!)
    expect(screen.getByTestId('location')).toHaveTextContent('/vehicle-stock/reports?bucket=over_90')
  })

  // Regression: the count was replaced by a rotating spinner while loading.
  it('WHEN the aged stock count is loading THEN a Skeleton is shown instead of a spinner', () => {
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({
      data: undefined,
      isLoading: true,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter><AgedStockDashboardWidget /></MemoryRouter>
      </QueryClientProvider>,
    )

    expect(container.querySelector('.animate-pulse')).not.toBeNull()
    expect(container.querySelector('.animate-spin')).toBeNull()
  })

  it('WHEN the aged stock report is loading THEN no cost basis of € 0,00 is shown', () => {
    vi.mocked(vehicleStockApi.useVehicleStockAgeReport).mockReturnValue({
      data: undefined,
      isLoading: true,
    } as unknown as ReturnType<typeof vehicleStockApi.useVehicleStockAgeReport>)
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter><AgedStockDashboardWidget /></MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.queryByText(/Kostenbasis/)).not.toBeInTheDocument()
  })
})
