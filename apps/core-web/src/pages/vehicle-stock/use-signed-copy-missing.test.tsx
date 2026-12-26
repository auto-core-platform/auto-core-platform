import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { VehiclePurchase } from '@/api/vehicle-stock'
import { useSignedCopyMissing } from './use-signed-copy-missing'

const mocks = vi.hoisted(() => ({ data: undefined as { signed_copy: object | null } | undefined }))

vi.mock('@/api/vehicle-purchase-contract', () => ({ usePurchaseContract: () => ({ data: mocks.data }) }))

const purchase = (over: Partial<VehiclePurchase> = {}) =>
  ({ id: 'p1', status: 'DRAFT', acquisition_kind: 'DIRECT', ...over }) as VehiclePurchase
const missing = (value: VehiclePurchase | undefined) => renderHook(() => useSignedCopyMissing(value)).result.current

describe('useSignedCopyMissing (AUT-4509)', () => {
  beforeEach(() => {
    mocks.data = { signed_copy: null }
  })

  it('warns for a direct draft without a signed copy', () => {
    expect(missing(purchase())).toBe(true)
  })

  it('does not warn once the copy is stored', () => {
    mocks.data = { signed_copy: {} }
    expect(missing(purchase())).toBe(false)
  })

  it('does not warn while the contract state is unknown', () => {
    mocks.data = undefined
    expect(missing(purchase())).toBe(false)
  })

  it.each([
    { status: 'RECEIVED' as const },
    { acquisition_kind: 'TRADE_IN' as const },
    { acquisition_kind: 'OPENING_BALANCE' as const },
  ])('does not warn for %o', (over) => {
    expect(missing(purchase(over))).toBe(false)
  })
})
