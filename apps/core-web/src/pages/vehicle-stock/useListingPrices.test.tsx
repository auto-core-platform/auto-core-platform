import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as listingApi from '@/api/vehicle-listing'
import { useListingPrices } from './useVehicleSalePrice'

vi.mock('@/api/vehicle-listing', () => ({ useVehicleListing: vi.fn(() => ({ data: null })) }))

describe('useListingPrices (AUT-3598)', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    ['a new sale', 'new', undefined, true],
    ['a draft', 'sale-1', 'DRAFT', true],
    ['an invoiced sale', 'sale-1', 'INVOICED', false],
    ['a reversed sale', 'sale-1', 'REVERSED', false],
    ['a sale that is still loading', 'sale-1', undefined, false],
  ] as const)('WHEN %s is opened THEN the listing request follows its state', (_case, routeSaleId, status, requested) => {
    renderHook(() => useListingPrices('veh-1', routeSaleId, status))

    expect(listingApi.useVehicleListing).toHaveBeenCalledWith('veh-1', requested)
  })
})
