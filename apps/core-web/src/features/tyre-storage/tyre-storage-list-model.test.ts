import { describe, expect, it } from 'vitest'

import type { StorageLocation } from '@/api/locations'

import { TYRE_STORAGE_FEE_OPEN, TYRE_STORAGE_FILTER_ALL } from './tyre-storage-list-constants'
import {
  buildTyreSetListParams,
  countActiveTyreStorageFilters,
  filterCustomerStorageLocations,
  filtersLockedForDueView,
  tyreStoragePageSizeOptions,
} from './tyre-storage-list-model'

function location(type: StorageLocation['type']): StorageLocation {
  return { id: 'loc-1', name: 'Rack', code: 'R1', type }
}

describe('condition filter (AUT-4196)', () => {
  const filters = {
    search: '', season: TYRE_STORAGE_FILTER_ALL, status: TYRE_STORAGE_FILTER_ALL, locationId: TYRE_STORAGE_FILTER_ALL,
    dueFrom: '', dueTo: '', fee: TYRE_STORAGE_FILTER_ALL,
  }

  it('sends the picked condition to the list API and counts it as an active filter', () => {
    const picked = { ...filters, condition: 'LOW_TREAD' }
    expect(buildTyreSetListParams(picked, { page: 1, pageSize: 25 }).condition).toBe('LOW_TREAD')
    expect(countActiveTyreStorageFilters(picked)).toBe(1)
  })

  it('sends nothing while all conditions are shown', () => {
    const all = { ...filters, condition: TYRE_STORAGE_FILTER_ALL }
    expect(buildTyreSetListParams(all, { page: 1, pageSize: 25 }).condition).toBeUndefined()
  })
})

describe('buildTyreSetListParams', () => {
  it('omits ALL sentinels and blank strings from the API query', () => {
    expect(
      buildTyreSetListParams(
        {
          search: ' W-1 ',
          season: TYRE_STORAGE_FILTER_ALL,
          status: 'IN_STORAGE',
          locationId: TYRE_STORAGE_FILTER_ALL,
          customerId: 'cust-1',
          dueFrom: '',
          dueTo: '2026-12-01',
          fee: TYRE_STORAGE_FILTER_ALL,
          condition: TYRE_STORAGE_FILTER_ALL,
        },
        { page: 2, pageSize: 25 },
      ),
    ).toEqual({
      search: ' W-1 ',
      status: 'IN_STORAGE',
      customerId: 'cust-1',
      dueTo: '2026-12-01',
      page: 2,
      pageSize: 25,
    })
  })
})

describe('buildTyreSetListParams sorting', () => {
  const filters = {
    search: '',
    season: TYRE_STORAGE_FILTER_ALL,
    status: TYRE_STORAGE_FILTER_ALL,
    locationId: TYRE_STORAGE_FILTER_ALL,
    dueFrom: '',
    dueTo: '',
    fee: TYRE_STORAGE_FILTER_ALL,
    condition: TYRE_STORAGE_FILTER_ALL,
  }

  it('WHEN a column sort is active THEN sortField and sortDirection reach the API params', () => {
    const params = buildTyreSetListParams(filters, {
      page: 1,
      pageSize: 25,
      sortField: 'plannedSwapOn',
      sortDirection: 'desc',
    })
    expect(params).toMatchObject({ sortField: 'plannedSwapOn', sortDirection: 'desc' })
  })

  it('WHEN no sort is active THEN no sort params are sent', () => {
    const params = buildTyreSetListParams(filters, { page: 1, pageSize: 25 })
    expect(params.sortField).toBeUndefined()
    expect(params.sortDirection).toBeUndefined()
  })
})

describe('fee filter (AUT-2099)', () => {
  const base = {
    search: '',
    season: TYRE_STORAGE_FILTER_ALL,
    status: TYRE_STORAGE_FILTER_ALL,
    locationId: TYRE_STORAGE_FILTER_ALL,
    dueFrom: '',
    dueTo: '',
  }

  it('sends feeOpen only for the open-fee filter', () => {
    const page = { page: 1, pageSize: 25 }
    expect(buildTyreSetListParams({ ...base, fee: TYRE_STORAGE_FEE_OPEN, condition: TYRE_STORAGE_FILTER_ALL }, page).feeOpen).toBe('true')
    expect(buildTyreSetListParams({ ...base, fee: TYRE_STORAGE_FILTER_ALL, condition: TYRE_STORAGE_FILTER_ALL }, page).feeOpen).toBeUndefined()
  })

  it('counts the fee filter as active', () => {
    expect(countActiveTyreStorageFilters({ ...base, fee: TYRE_STORAGE_FEE_OPEN, condition: TYRE_STORAGE_FILTER_ALL })).toBe(1)
    expect(countActiveTyreStorageFilters({ ...base, fee: TYRE_STORAGE_FILTER_ALL, condition: TYRE_STORAGE_FILTER_ALL })).toBe(0)
  })
})

describe('filterCustomerStorageLocations', () => {
  it('keeps only customer_storage locations', () => {
    expect(
      filterCustomerStorageLocations([location('warehouse'), location('customer_storage')]),
    ).toEqual([location('customer_storage')])
  })
})

describe('list view resolution', () => {
  it('switches pagination and filter lock by view mode', () => {
    expect(tyreStoragePageSizeOptions('due')).toEqual([])
    expect(tyreStoragePageSizeOptions('all')).toBeUndefined()
    expect(filtersLockedForDueView('due')).toBe(true)
    expect(filtersLockedForDueView('all')).toBe(false)
  })
})
