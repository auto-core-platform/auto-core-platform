import { useCallback, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { useCustomer } from '@/api/customers'
import type { Customer } from '@/api/types'
import {
  TYRE_STORAGE_FILTER_ALL,
  type TyreStorageListViewMode,
} from '@/features/tyre-storage/tyre-storage-list-constants'

// Only values the filter selects offer: anything else would reach the list API, which answers 400.
const SEASON_VALUES = ['WINTER', 'SUMMER', 'ALL_SEASON']
const STATUS_VALUES = ['NEW', 'IN_STORAGE', 'ON_VEHICLE', 'DISPOSED']
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ISO_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** A hand-edited or stale link falls back to the default instead of sending a value the API rejects. */
function validParam(
  searchParams: URLSearchParams,
  key: string,
  isValid: (value: string) => boolean,
  fallback: string,
): string {
  const value = searchParams.get(key)
  return value !== null && isValid(value) ? value : fallback
}

function readFiltersFromSearchParams(searchParams: URLSearchParams) {
  const isUuid = (value: string) => UUID_PATTERN.test(value)
  const isIsoDay = (value: string) => ISO_DAY_PATTERN.test(value)
  return {
    search: searchParams.get('plate') ?? '',
    viewMode: (searchParams.get('view') === 'due' ? 'due' : 'all') as TyreStorageListViewMode,
    season: validParam(searchParams, 'season', (value) => SEASON_VALUES.includes(value), TYRE_STORAGE_FILTER_ALL),
    status: validParam(searchParams, 'status', (value) => STATUS_VALUES.includes(value), TYRE_STORAGE_FILTER_ALL),
    locationId: validParam(searchParams, 'locationId', isUuid, TYRE_STORAGE_FILTER_ALL),
    customerId: validParam(searchParams, 'customerId', isUuid, ''),
    dueFrom: validParam(searchParams, 'dueFrom', isIsoDay, ''),
    dueTo: validParam(searchParams, 'dueTo', isIsoDay, ''),
  }
}

function withFilterParam(prev: URLSearchParams, key: string, value: string | undefined): URLSearchParams {
  const next = new URLSearchParams(prev)
  if (!value || value === TYRE_STORAGE_FILTER_ALL) {
    next.delete(key)
  } else {
    next.set(key, value)
  }
  return next
}

function resolveCustomerFilter(
  customerId: string,
  selectedCustomer: Customer | null,
  fetchedCustomer: Customer | undefined,
): Customer | null {
  if (!customerId) return null
  if (selectedCustomer?.id === customerId) return selectedCustomer
  return fetchedCustomer ?? null
}

export function useTyreStorageListFilterState() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null)
  const [createOpen, setCreateOpen] = useState(false)

  const parsed = readFiltersFromSearchParams(searchParams)
  const customerLookupId = selectedCustomer?.id === parsed.customerId ? '' : parsed.customerId
  const customerQuery = useCustomer<Customer>(customerLookupId)
  // A linked customer that cannot be loaded would filter the list by an id the customer field cannot show or clear.
  const customerId = customerQuery.isError ? '' : parsed.customerId
  const customerFilter = resolveCustomerFilter(customerId, selectedCustomer, customerQuery.data)

  const updateParam = useCallback(
    (key: string, value: string | undefined, replace = false) => {
      setSearchParams((prev) => withFilterParam(prev, key, value), { replace })
    },
    [setSearchParams],
  )

  const setSearch = useCallback((value: string) => updateParam('plate', value, true), [updateParam])
  const setViewMode = useCallback(
    (mode: TyreStorageListViewMode) => updateParam('view', mode === 'due' ? 'due' : undefined),
    [updateParam],
  )
  const setSeason = useCallback((value: string) => updateParam('season', value), [updateParam])
  const setStatus = useCallback((value: string) => updateParam('status', value), [updateParam])
  const setLocationId = useCallback((value: string) => updateParam('locationId', value), [updateParam])
  const setCustomerFilter = useCallback(
    (customer: Customer | null) => {
      setSelectedCustomer(customer)
      updateParam('customerId', customer?.id)
    },
    [updateParam],
  )
  const setDueFrom = useCallback((value: string) => updateParam('dueFrom', value), [updateParam])
  const setDueTo = useCallback((value: string) => updateParam('dueTo', value), [updateParam])

  return {
    ...parsed,
    customerId: customerId || undefined,
    customerFilter,
    setSearch,
    setViewMode,
    setSeason,
    setStatus,
    setLocationId,
    setCustomerFilter,
    setDueFrom,
    setDueTo,
    createOpen,
    setCreateOpen,
  }
}
