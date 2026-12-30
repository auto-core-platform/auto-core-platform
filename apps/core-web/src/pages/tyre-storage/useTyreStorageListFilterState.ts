import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { useCustomer } from '@/api/customers'
import type { Customer } from '@/api/types'
import {
  TYRE_STORAGE_CONDITIONS,
  TYRE_STORAGE_FEE_OPEN,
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
    condition: validParam(searchParams, 'condition', (value) => TYRE_STORAGE_CONDITIONS.includes(value), TYRE_STORAGE_FILTER_ALL),
    fee: validParam(searchParams, 'fee', (value) => value === TYRE_STORAGE_FEE_OPEN, TYRE_STORAGE_FILTER_ALL),
  }
}

function withFilterParam(prev: URLSearchParams, key: string, value: string | undefined): URLSearchParams {
  const next = new URLSearchParams(prev)
  // A changed search or filter starts on page 1 again (AUT-4189).
  next.delete('page')
  if (!value || value === TYRE_STORAGE_FILTER_ALL) {
    next.delete(key)
  } else {
    next.set(key, value)
  }
  return next
}

// Suites that automock the customers API make useCustomer return undefined.
const NO_CUSTOMER_QUERY: { isError?: boolean; data?: Customer } = {}

/** Resolves the customer filter; a linked customer that cannot be loaded is dropped so no invisible filter stays active. */
function useCustomerFilter(linkedId: string, selectedCustomer: Customer | null) {
  const matchesSelection = selectedCustomer?.id === linkedId
  const query = useCustomer<Customer>(matchesSelection ? '' : linkedId) ?? NO_CUSTOMER_QUERY
  const customerId = query.isError ? '' : linkedId
  const customerFilter = matchesSelection ? selectedCustomer : (query.data ?? null)
  return { customerId, customerFilter }
}

type UpdateParam = (key: string, value: string | undefined, replace?: boolean) => void

// A view change is held until it reaches the URL: a `?action=` dispatch changes it in the same tick that the
// action param is removed, and two URL writes in one tick would drop the first.
function useViewModeParam(urlView: TyreStorageListViewMode, updateParam: UpdateParam) {
  const [pendingView, setPendingView] = useState<TyreStorageListViewMode | null>(null)
  useEffect(() => {
    if (pendingView === null) return
    if (pendingView === urlView) {
      setPendingView(null)
      return
    }
    updateParam('view', pendingView === 'due' ? 'due' : undefined)
  }, [pendingView, urlView, updateParam])
  return [pendingView ?? urlView, setPendingView] as const
}

function useDeskFilterSetters(updateParam: UpdateParam) {
  const setFee = useCallback((value: string) => updateParam('fee', value), [updateParam])
  const setCondition = useCallback((value: string) => updateParam('condition', value), [updateParam])
  return { setFee, setCondition }
}

export function useTyreStorageListFilterState() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null)
  const [createOpen, setCreateOpen] = useState(false)

  const parsed = readFiltersFromSearchParams(searchParams)
  const { customerId, customerFilter } = useCustomerFilter(parsed.customerId, selectedCustomer)

  const updateParam = useCallback(
    (key: string, value: string | undefined, replace = false) => {
      setSearchParams((prev) => withFilterParam(prev, key, value), { replace })
    },
    [setSearchParams],
  )

  const setSearch = useCallback((value: string) => updateParam('plate', value, true), [updateParam])
  const [viewMode, setViewMode] = useViewModeParam(parsed.viewMode, updateParam)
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
  const { setFee, setCondition } = useDeskFilterSetters(updateParam)

  return {
    ...parsed,
    viewMode,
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
    setFee,
    setCondition,
    createOpen,
    setCreateOpen,
  }
}
