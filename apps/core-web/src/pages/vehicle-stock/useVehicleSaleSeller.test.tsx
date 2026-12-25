import { act, cleanup, renderHook } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VehicleSale } from '@/api/vehicle-stock'
import { useVehicleSaleSeller } from './useVehicleSaleSeller'

vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('@/access/access', () => ({ can: () => false }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: undefined }) }))
vi.mock('@/api/employees', () => ({ useEmployees: () => ({ data: undefined }) }))

const created = { id: 'sale-1', seller_employee_id: 'server-seller' } as VehicleSale

function setup() {
  return renderHook(({ existing }: { existing?: VehicleSale }) => useVehicleSaleSeller(existing), {
    wrapper: MemoryRouter,
    initialProps: {} as { existing?: VehicleSale },
  })
}

describe('useVehicleSaleSeller after creating the sale', () => {
  afterEach(cleanup)

  it('takes over the seller the server assigned when none was picked', () => {
    const { result, rerender } = setup()
    act(() => result.current.adoptSale('sale-1'))
    rerender({ existing: created })
    expect(result.current.sellerId).toBe('server-seller')
  })

  it('keeps a pick made while the first save ran', () => {
    const { result, rerender } = setup()
    act(() => {
      result.current.adoptSale('sale-1')
      result.current.selectSeller(null)
    })
    rerender({ existing: created })
    expect(result.current.sellerId).toBeNull()
  })
})
