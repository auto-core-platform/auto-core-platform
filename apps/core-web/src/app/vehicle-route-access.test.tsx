import * as React from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { RequirePermission } from '@/access/RequirePermission'
import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'

const mocks = vi.hoisted(() => ({ access: null as unknown as Access, vehicleRequest: vi.fn() }))

vi.mock('@/access/use-access', () => ({
  useRetryAccess: () => vi.fn(),
  useAccess: () => mocks.access,
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

function VehicleListStub() {
  React.useEffect(() => {
    mocks.vehicleRequest('/api/vehicles')
  }, [])
  return <p>vehicle list</p>
}

function renderVehicleRoute() {
  return render(
    <RequirePermission anyOf={['vehicle.read']}>
      <VehicleListStub />
    </RequirePermission>,
  )
}

describe('vehicle routes (AUT-1757)', () => {
  it('never requests /api/vehicles for ACCOUNTING', () => {
    mocks.vehicleRequest.mockClear()
    mocks.access = accessForRole('ACCOUNTING')
    renderVehicleRoute()
    expect(screen.queryByText('vehicle list')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('access.none')
    expect(mocks.vehicleRequest).not.toHaveBeenCalled()
  })

  it('still requests /api/vehicles for SALES', () => {
    mocks.vehicleRequest.mockClear()
    mocks.access = accessForRole('SALES')
    renderVehicleRoute()
    expect(screen.getByText('vehicle list')).toBeInTheDocument()
    expect(mocks.vehicleRequest).toHaveBeenCalledTimes(1)
  })
})
