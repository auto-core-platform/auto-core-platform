import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { vehicleKeys } from '@/api/vehicles'

import { VehicleInfoCard } from './VehicleInfoCard'
import type { VehicleDetailResponse } from './vehicle-detail-model'

const mocks = vi.hoisted(() => ({ mutateAsync: vi.fn() }))

vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { effectiveCapabilities: null } }),
}))
vi.mock('@/api/vehicles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/vehicles')>()),
  useUpdateVehicle: () => ({ mutateAsync: mocks.mutateAsync }),
}))
vi.mock('./useVehiclePlateInlineSave', () => ({ useVehiclePlateInlineSave: () => ({ savePlate: vi.fn(), notice: null }) }))
vi.mock('@/components/vehicles/VehicleGewaehrleistungSection', () => ({ VehicleGewaehrleistungSection: () => null }))
vi.mock('@/components/custom-fields/CustomFieldsSection', () => ({
  CustomFieldsSection: ({
    onSaveField,
    onReload,
  }: {
    onSaveField: (key: string, value: string | null, seen: unknown) => Promise<unknown>
    onReload: () => Promise<unknown>
  }) => (
    <>
      <button type="button" onClick={() => void onSaveField('stellplatz', 'C1', 'B4').catch(() => undefined)}>
        save field
      </button>
      <button type="button" onClick={() => void onReload()}>
        reload record
      </button>
    </>
  ),
}))

const vehicle = {
  id: 'veh-1',
  year: 2018,
  make: 'Audi',
  model: 'A4',
  pickerl_due: null,
  sales: [],
  customer: null,
} as unknown as VehicleDetailResponse

afterEach(cleanup)

describe('custom field in the Akte (AUT-4283)', () => {
  it('WHEN a field is saved THEN the sent value is the one a following edit starts from', () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(vehicleKeys.detail('veh-1'), { ...vehicle, custom_fields: { stellplatz: 'B4', flottennummer: 'FL-1' } })
    mocks.mutateAsync.mockResolvedValue({})
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <VehicleInfoCard vehicle={vehicle} />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'save field' }))

    expect(queryClient.getQueryData(vehicleKeys.detail('veh-1'))).toMatchObject({
      custom_fields: { stellplatz: 'C1', flottennummer: 'FL-1' },
    })
  })

  it('WHEN a save is refused THEN the value from before is shown again, so a retry is sent', async () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(vehicleKeys.detail('veh-1'), { ...vehicle, custom_fields: { stellplatz: 'B4' } })
    mocks.mutateAsync.mockRejectedValue(new Error('offline'))
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <VehicleInfoCard vehicle={vehicle} />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'save field' }))

    await waitFor(() =>
      expect(queryClient.getQueryData(vehicleKeys.detail('veh-1'))).toMatchObject({ custom_fields: { stellplatz: 'B4' } }),
    )
  })

  it('WHEN a field is saved inline THEN the value the editor saw goes with it', () => {
    mocks.mutateAsync.mockResolvedValue({})
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <VehicleInfoCard vehicle={vehicle} />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'save field' }))

    expect(mocks.mutateAsync).toHaveBeenCalledWith({
      id: 'veh-1',
      data: { custom_fields: { stellplatz: 'C1' }, expected_values: { custom_fields: { stellplatz: 'B4' } } },
    })
  })

  it('WHEN a conflict asks to reload THEN the vehicle is read again (AUT-4284)', () => {
    const queryClient = new QueryClient()
    const refetch = vi.spyOn(queryClient, 'refetchQueries')
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <VehicleInfoCard vehicle={vehicle} />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'reload record' }))

    expect(refetch).toHaveBeenCalledWith({ queryKey: vehicleKeys.detail('veh-1'), exact: true }, { throwOnError: true })
  })
})
