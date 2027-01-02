import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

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
  CustomFieldsSection: ({ onSaveField }: { onSaveField: (key: string, value: string | null, seen: unknown) => void }) => (
    <button type="button" onClick={() => onSaveField('stellplatz', 'C1', 'B4')}>
      save field
    </button>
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
  it('WHEN a field is saved inline THEN the value the editor saw goes with it', () => {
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
})
