import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VehicleStockDetail } from '@/api/vehicle-stock'
import deVehicleStock from '../../../../../locales/de/vehicleStock.json'
import { VehicleSaleTitle } from './VehicleSaleHeader'

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/hooks/useGuardedNavigate', () => ({ useGuardedNavigate: () => vi.fn() }))

const car = { id: 'veh-1', year: 2024, make: 'Audi', model: 'A4', vin: null }

const renderTitle = (notDeliverable: boolean) =>
  render(
    <MemoryRouter>
      <VehicleSaleTitle
        vehicleId="veh-1"
        vehicle={{ ...car, not_deliverable: notDeliverable } as unknown as VehicleStockDetail}
        sale={undefined}
        canOpenStock
      />
    </MemoryRouter>,
  )

afterEach(cleanup)

describe('VehicleSaleTitle', () => {
  it('shows on the sale page that a damaged car must not be delivered', () => {
    renderTitle(true)
    expect(screen.getByText(deVehicleStock.arrival.notDeliverable).textContent).toBe(deVehicleStock.arrival.notDeliverable)
  })

  it('shows no mark for a car without open findings', () => {
    renderTitle(false)
    expect(screen.queryByText(deVehicleStock.arrival.notDeliverable)).toBeNull()
  })
})
