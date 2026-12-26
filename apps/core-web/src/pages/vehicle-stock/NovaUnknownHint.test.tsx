import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as novaApi from '@/api/vehicle-nova-status'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { NovaUnknownHint } from './NovaUnknownHint'

const role = vi.hoisted(() => ({ value: 'SALES' }))
vi.mock('@/features/actions/use-action-access', async () => {
  const { accessForRole: forRole } = await import('@/access/test-access')
  return { useActionAccess: () => forRole(role.value as Parameters<typeof accessForRole>[0]) }
})
vi.mock('@/api/vehicle-nova-status')

const vehicle = { id: 'veh-1', inventory_role: 'USED' }

describe('NovaUnknownHint (AUT-4568)', () => {
  beforeEach(() => {
    vi.mocked(novaApi.useVehicleNovaStatus).mockReturnValue(
      { data: { status: 'UNKNOWN', entries: [] } } as unknown as ReturnType<typeof novaApi.useVehicleNovaStatus>,
    )
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('WHEN SALES sells a used car with unknown status THEN the hint shows', () => {
    role.value = 'SALES'
    render(<NovaUnknownHint vehicle={vehicle} isDraft />)

    expect(screen.getByRole('status')).toHaveTextContent(deVehicleStock.nova.unknownSaleHint)
  })

  it('WHEN ACCOUNTING reads the sale THEN the status is not requested and nothing shows', () => {
    role.value = 'ACCOUNTING'
    render(<NovaUnknownHint vehicle={vehicle} isDraft />)

    expect(novaApi.useVehicleNovaStatus).toHaveBeenCalledWith('veh-1', false)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
