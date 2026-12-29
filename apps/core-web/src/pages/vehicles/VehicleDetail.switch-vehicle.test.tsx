import { useEffect } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as vehiclesApi from '@/api/vehicles'
import { deVehicles } from '@/test/de-vehicles'
import VehicleDetail from './VehicleDetail'

vi.mock('@/components/tasks/RecordTasksCard', () => ({ RecordTasksCard: () => null }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', async (original) => ({
  ...await original<typeof import('@/api/auth-session')>(),
  useAuthSession: () => ({ data: { effectiveCapabilities: {} } }),
}))
vi.mock('@/api/vehicles')
vi.mock('@/api/vehicle-lifecycle', () => ({ useReactivateVehicle: () => ({ mutateAsync: vi.fn() }) }))
vi.mock('@/components/online-booking/OpenBookingRequestsHint', () => ({ OpenBookingRequestsHint: () => null }))
vi.mock('./VehicleInfoCard', () => ({ VehicleInfoCard: () => null }))
vi.mock('./VehicleOrderTabs', () => ({ VehicleOrderTabs: () => null }))
vi.mock('./VehiclePartiesSection', () => ({ VehiclePartiesSection: () => null }))
vi.mock('./VehicleDeclinedWork', () => ({ VehicleDeclinedWork: () => null }))
vi.mock('./VehicleNoticesSection', () => ({ VehicleNoticesSection: () => null }))
vi.mock('./VehicleMoreMenu', () => ({ VehicleMoreMenu: () => null }))
vi.mock('./ChangeCustomerDialog', () => ({ ChangeCustomerDialog: () => null }))
vi.mock('./useVehicleDetailMutations', () => ({ useChangeCustomer: () => ({ openDialog: vi.fn(), dialogProps: {} }) }))
vi.mock('@/components/workshop/WorkshopOrderIntakeDialog', () => ({ WorkshopOrderIntakeDialog: () => null }))

const vehicle = (id: string, plate: string) => ({
  id, plate, make: 'VW', model: 'Golf', year: 2019, vin: null, engine_code: null, customer: null,
  sales_orders: [], workshop_orders: [], invoices: [], sales: [],
})
const vehicles: Record<string, ReturnType<typeof vehicle>> = {
  'veh-a': vehicle('veh-a', 'W-AAA1'),
  'veh-b': vehicle('veh-b', 'W-BBB2'),
}

const mutateAsync = vi.fn()
let navigate: NavigateFunction
function NavigateProbe() {
  const current = useNavigate()
  useEffect(() => {
    navigate = current
  }, [current])
  return null
}

describe('VehicleDetail switching vehicles (AUT-3634)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Both vehicles are cached: no loading state between them that would unmount the page.
    vi.mocked(vehiclesApi.useVehicle).mockImplementation(
      (id) => ({ data: vehicles[id], isLoading: false, isError: false, error: null }) as unknown as ReturnType<typeof vehiclesApi.useVehicle>,
    )
    vi.mocked(vehiclesApi.useUpdateVehicle).mockReturnValue({ mutateAsync } as unknown as ReturnType<typeof vehiclesApi.useUpdateVehicle>)
    vi.mocked(vehiclesApi.useCreateVehicle).mockReturnValue({ mutateAsync: vi.fn() } as unknown as ReturnType<typeof vehiclesApi.useCreateVehicle>)
  })
  afterEach(() => cleanup())

  it('WHEN the route moves to another vehicle while the edit dialog holds input THEN nothing of it can be saved there', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/vehicles/veh-a']}>
          <NavigateProbe />
          <Routes>
            <Route path='/vehicles/:id' element={<VehicleDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: deVehicles.detail.editVehicle }))
    fireEvent.change(await screen.findByDisplayValue('Golf'), { target: { value: 'Typed for A' } })

    await act(async () => { await navigate('/vehicles/veh-b') })

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(mutateAsync).not.toHaveBeenCalled()
    // B's own dialog starts from B.
    fireEvent.click(screen.getByRole('button', { name: deVehicles.detail.editVehicle }))
    expect(await screen.findByDisplayValue('W-BBB2')).toBeInTheDocument()
    expect(screen.queryByDisplayValue('Typed for A')).not.toBeInTheDocument()
  })
})
