import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { WorkshopOrder } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import deCommon from '../../../../../../locales/de/common.json'
import { CustomerVehicleInfo } from './OrderHeader'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('./OrderIntakeValueField', () => ({ OrderIntakeValueField: () => null }))
vi.mock('./OrderIntakeHistory', () => ({ OrderIntakeHistory: () => null }))

vi.mock('./OrderTimesEditor', () => ({ OrderTimesEditor: () => null }))

registerGermanUiForTests()
afterEach(cleanup)

describe('order vehicle card (AUT-3639)', () => {
  it('marks an electric vehicle in the order', () => {
    const order = {
      id: 'o1', status: 'IN_PROGRESS', customer: null,
      vehicle: { id: 'v1', make: 'BMW', model: 'i3', year: 2020, plate: 'W-1', fuel_type: 'ELECTRIC', vehicle_type: 'CAR' },
    } as unknown as WorkshopOrder
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <CustomerVehicleInfo order={order} schedule={{ canEdit: false, onChange: () => undefined } as unknown as Parameters<typeof CustomerVehicleInfo>[0]['schedule']} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(screen.getByTestId('vehicle-kind-badges')).toHaveTextContent(deCommon.powertrain.electric)
  })
})
