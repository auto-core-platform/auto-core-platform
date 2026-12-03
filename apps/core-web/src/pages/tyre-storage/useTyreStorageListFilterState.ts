import { useCallback, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { useCustomer } from '@/api/customers'
import type { Customer } from '@/api/types'
import {
  TYRE_STORAGE_FILTER_ALL,
  type TyreStorageListViewMode,
} from '@/features/tyre-storage/tyre-storage-list-constants'

function readFiltersFromSearchParams(searchParams: URLSearchParams) {
  return {
    search: searchParams.get('plate') ?? '',
    viewMode: (searchParams.get('view') === 'due' ? 'due' : 'all') as TyreStorageListViewMode,
    season: searchParams.get('season') ?? TYRE_STORAGE_FILTER_ALL,
    status: searchParams.get('status') ?? TYRE_STORAGE_FILTER_ALL,
    locationId: searchParams.get('locationId') ?? TYRE_STORAGE_FILTER_ALL,
    customerId: searchParams.get('customerId') ?? '',
    dueFrom: searchParams.get('dueFrom') ?? '',
    dueTo: searchParams.get('dueTo') ?? '',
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
  const { data: fetchedCustomer } = useCustomer<Customer>(customerLookupId)
  const customerFilter = resolveCustomerFilter(parsed.customerId, selectedCustomer, fetchedCustomer)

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
    customerId: parsed.customerId || undefined,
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
