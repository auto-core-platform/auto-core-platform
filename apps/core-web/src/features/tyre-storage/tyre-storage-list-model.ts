import type { StorageLocation } from '@/api/locations'
import type { TyreSet } from '@/api/tyre-storage'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'

import { TYRE_STORAGE_FEE_OPEN, TYRE_STORAGE_FILTER_ALL, type TyreStorageListViewMode } from './tyre-storage-list-constants'

export type TyreStorageListFilterState = {
  search: string
  season: string
  status: string
  locationId: string
  customerId?: string
  dueFrom: string
  dueTo: string
  /** `OPEN` = stored sets without a fee for the current season; otherwise the all-value. */
  fee: string
  /** `LOW_TREAD` / `TOO_OLD`; otherwise the all-value. */
  condition: string
}

export type TyreSetListQueryParams = {
  search?: string
  season?: string
  status?: string
  locationId?: string
  customerId?: string
  dueFrom?: string
  dueTo?: string
  feeOpen?: 'true'
  condition?: 'LOW_TREAD' | 'TOO_OLD'
  pageSize?: number
  page?: number
  sortField?: string
  sortDirection?: 'asc' | 'desc'
}

function optionalFilter(value: string): string | undefined {
  return value === TYRE_STORAGE_FILTER_ALL ? undefined : value
}

/** Maps filter UI state and table pagination into the tyre-sets list API params. */
export function buildTyreSetListParams(
  filters: TyreStorageListFilterState,
  queryParams: Pick<DataTableQueryParams, 'page' | 'pageSize' | 'sortField' | 'sortDirection'>,
): TyreSetListQueryParams {
  return {
    search: filters.search || undefined,
    season: optionalFilter(filters.season),
    status: optionalFilter(filters.status),
    locationId: optionalFilter(filters.locationId),
    customerId: filters.customerId,
    dueFrom: filters.dueFrom || undefined,
    dueTo: filters.dueTo || undefined,
    feeOpen: filters.fee === TYRE_STORAGE_FEE_OPEN ? 'true' : undefined,
    condition: optionalFilter(filters.condition) as TyreSetListQueryParams['condition'],
    pageSize: queryParams.pageSize,
    page: queryParams.page,
    sortField: queryParams.sortField,
    sortDirection: queryParams.sortField ? queryParams.sortDirection : undefined,
  }
}

/**
 * The lookup at other sites for an empty search (AUT-4189). Rack, due date and fee belong to the active site, and
 * the lookup cannot filter by condition (AUT-4196), so with one of them set nothing is asked.
 */
export function tyreSetElsewhereParams(params: TyreSetListQueryParams) {
  const { search, season, status, customerId, locationId, dueFrom, dueTo, feeOpen, condition } = params
  if (!search?.trim() || locationId || dueFrom || dueTo || feeOpen || condition) return null
  return { search, season, status, customerId }
}

export function filterCustomerStorageLocations(locations: StorageLocation[]): StorageLocation[] {
  return locations.filter((loc) => loc.type === 'customer_storage')
}

export function tyreStoragePageSizeOptions(viewMode: TyreStorageListViewMode): number[] | undefined {
  return viewMode === 'due' ? [] : undefined
}

export function filtersLockedForDueView(viewMode: TyreStorageListViewMode): boolean {
  return viewMode === 'due'
}

/** Formats "<locationCode> · <binLabel>" when IN_STORAGE, rack only when no bin, or emDash when not stored. */
export function formatTyreSetRackAndBin(
  tyreSet: Pick<TyreSet, 'status' | 'locationCode' | 'binLabel'>,
  emDash: string,
): string {
  if (tyreSet.status !== 'IN_STORAGE') return emDash
  return [tyreSet.locationCode, tyreSet.binLabel].filter(Boolean).join(' · ') || emDash
}

export function formatStorageLocationOption(location: Pick<StorageLocation, 'code' | 'name'>): string {
  return location.name ? `${location.code} · ${location.name}` : location.code
}

export function countActiveTyreStorageFilters(
  filters: Pick<
    TyreStorageListFilterState,
    'customerId' | 'season' | 'status' | 'locationId' | 'dueFrom' | 'dueTo' | 'fee' | 'condition'
  >,
): number {
  return [
    Boolean(filters.customerId),
    filters.season !== TYRE_STORAGE_FILTER_ALL,
    filters.status !== TYRE_STORAGE_FILTER_ALL,
    filters.locationId !== TYRE_STORAGE_FILTER_ALL,
    Boolean(filters.dueFrom),
    Boolean(filters.dueTo),
    filters.fee === TYRE_STORAGE_FEE_OPEN,
    filters.condition !== TYRE_STORAGE_FILTER_ALL,
  ].filter(Boolean).length
}

