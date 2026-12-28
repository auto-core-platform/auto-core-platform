import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'

/**
 * Table filter ids (also the `filter_*` URL keys) of the stock list filters and the API query parameter of each.
 * The make filter is `brand`: a `make` filter is read as a search term.
 */
export const VEHICLE_STOCK_FILTER_PARAMS = {
  brand: 'make',
  price_max: 'price_max',
  standing_days_over: 'standing_days_over',
} as const

export type VehicleStockFilterId = keyof typeof VEHICLE_STOCK_FILTER_PARAMS

const NUMERIC_FILTERS: ReadonlySet<string> = new Set(['price_max', 'standing_days_over'])

/** A number filter takes digits and one decimal point only, so a hand-edited link cannot make the API refuse the list. */
function isUsable(id: string, value: string) {
  return value.trim() !== '' && (!NUMERIC_FILTERS.has(id) || /^\d+(\.\d+)?$/.test(value))
}

/** The list filters that are set, by API query parameter. */
export function vehicleStockFilterParams(queryParams: DataTableQueryParams) {
  const params: Partial<Record<'make' | 'price_max' | 'standing_days_over', string>> = {}
  for (const { field, value } of queryParams.filters) {
    if (!Object.hasOwn(VEHICLE_STOCK_FILTER_PARAMS, field) || !isUsable(field, value)) continue
    params[VEHICLE_STOCK_FILTER_PARAMS[field as VehicleStockFilterId]] = value.trim()
  }
  return params
}

/** The query for the offset list: unusable filter values are dropped before they reach the URL builder. */
export function withUsableVehicleStockFilters(queryParams?: DataTableQueryParams): DataTableQueryParams | undefined {
  if (!queryParams) return queryParams
  return {
    ...queryParams,
    filters: queryParams.filters.filter(
      ({ field, value }) => !Object.hasOwn(VEHICLE_STOCK_FILTER_PARAMS, field) || isUsable(field, value),
    ),
  }
}

/**
 * Identity of one list request. The cursor list latches its offset fallback under this key and the offset
 * list reads it back, so both must build it here.
 */
export function vehicleStockEpisodeKey(params: Record<string, string | undefined>) {
  return JSON.stringify({
    search: params.search ?? '',
    stock_status: params.stock_status ?? '',
    make: params.make ?? '',
    price_max: params.price_max ?? '',
    standing_days_over: params.standing_days_over ?? '',
    sortField: params.sortField ?? '',
    sortDirection: params.sortDirection ?? '',
  })
}
